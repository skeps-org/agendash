"use strict";
const semver = require("semver");
const { ObjectId } = require("mongodb"); // We rely on the Agenda's "mongodb", thus our package.json lists "*" as required version

// Only errors built here have their message sent to the client.
const clientError = (message) => Object.assign(new Error(message), { expose: true });

module.exports = function (agenda, options) {
  options = options || {};

  agenda.on("ready", () => {
    const collection = agenda._collection.collection || agenda._collection;
    collection.createIndexes(
      [
        { key: { nextRunAt: -1, lastRunAt: -1, lastFinishedAt: -1 } },
        { key: { name: 1, nextRunAt: -1, lastRunAt: -1, lastFinishedAt: -1 } },
      ],
      (error) => {
        if (error) {
          // Ignoring for now
        }
      }
    );

    // Mongoose internals changed at some point. This will fix crash for older versions.
    const mdb = agenda._mdb.admin ? agenda._mdb : agenda._mdb.db;

    mdb.admin().serverInfo((error, serverInfo) => {
      if (error) {
        throw error;
      }

      if (!semver.satisfies(semver.coerce(serverInfo.version), ">=3.6.0")) {
        throw new Error("MongoDB version not supported");
      }
    });
  });

  const liveCollection = () => agenda._collection.collection || agenda._collection;
  const getDb = () => (agenda._mdb.admin ? agenda._mdb : agenda._mdb.db);
  const isLive = (name) => !name || name === liveCollection().collectionName;

  // Extra collections are readable only when they match options.collectionPattern.
  const matchesPattern = (name) => {
    const pattern = options.collectionPattern;
    if (!(pattern instanceof RegExp) || typeof name !== "string") {
      return false;
    }
    pattern.lastIndex = 0;
    return pattern.test(name);
  };

  const resolveCollection = (name) => {
    if (isLive(name)) {
      return liveCollection();
    }
    if (!matchesPattern(name)) {
      throw clientError(`Collection not allowed: ${name}`);
    }
    return getDb().collection(name);
  };

  // Delete and create act on the live collection only; requeue may read from an archive.
  const assertLive = (name) => {
    if (!isLive(name)) {
      throw clientError("Collection is read-only");
    }
  };

  const listCollections = async () => {
    const live = liveCollection().collectionName;
    if (!(options.collectionPattern instanceof RegExp)) {
      return { live, collections: [live] };
    }
    const all = await getDb().listCollections().toArray();
    const others = all
      .map((c) => c.name)
      .filter((name) => name !== live && matchesPattern(name))
      .sort()
      .reverse();
    return { live, collections: [live, ...others] };
  };

  const applyPropertyMatch = (preMatch, query, property, isObjectId) => {
    if (!query || !property) {
      return;
    }

    if (isObjectId) {
      preMatch[property] = new ObjectId(query);
    } else if (/^\d+$/.test(query)) {
      preMatch[property] = Number.parseInt(query, 10);
    } else {
      preMatch[property] = { $regex: query, $options: "i" };
    }
  };

  // Options = {query = '', property = '', isObjectId = false, query2 = '', property2 = '', isObjectId2 = false, query3 = '', property3 = '', isObjectId3 = false, limit, skip}
  const getJobs = function (job, state, options) {
    const preMatch = {};
    if (job) {
      preMatch.name = job;
    }

    applyPropertyMatch(preMatch, options.query, options.property, options.isObjectId);
    applyPropertyMatch(preMatch, options.query2, options.property2, options.isObjectId2);
    applyPropertyMatch(preMatch, options.query3, options.property3, options.isObjectId3);

    const postMatch = {};
    if (state) {
      postMatch[state] = true;
    }

    const collection = options.collection;
    const aggregateQuery = [
      { $match: preMatch },
      {
        // No repeatInterval here: Azure Cosmos DB rejects a multi-field sort
        // without a matching compound index, and this key order matches the
        // { nextRunAt, lastRunAt, lastFinishedAt } index created on "ready".
        $sort: {
          nextRunAt: -1,
          lastRunAt: -1,
          lastFinishedAt: -1,
        },
      },
      {
        $project: {
          job: "$$ROOT",
          _id: "$$ROOT._id",
          running: {
            $and: ["$lastRunAt", { $gt: ["$lastRunAt", "$lastFinishedAt"] }],
          },
          scheduled: {
            $and: ["$nextRunAt", { $gte: ["$nextRunAt", new Date()] }],
          },
          queued: {
            $and: [
              "$nextRunAt",
              { $gte: [new Date(), "$nextRunAt"] },
              { $gte: ["$nextRunAt", "$lastFinishedAt"] },
            ],
          },
          completed: {
            $and: [
              "$lastFinishedAt",
              { $gt: ["$lastFinishedAt", "$failedAt"] },
            ],
          },
          failed: {
            $and: [
              "$lastFinishedAt",
              "$failedAt",
              { $eq: ["$lastFinishedAt", "$failedAt"] },
            ],
          },
          repeating: {
            $and: ["$repeatInterval", { $ne: ["$repeatInterval", null] }],
          },
        },
      },
      { $match: postMatch }
    ];
    const standardMongoDBQuery = [

      {
        $facet: {
          pages: [
            { $count: "totalMatchs" },
            {
              $project: {
                totalPages: {
                  $ceil: { $divide: ["$totalMatchs", options.limit] },
                },
              },
            },
          ],
          filtered: [{ $skip: options.skip }, { $limit: options.limit }],
        }
      }
    ]
    const awsDocumentDBQuery = [
      { $skip: options.skip},
      { $limit: options.limit },
      {
        $group: {
          _id: null,
          totalMatchs: {
            $sum: 1
          },
          results: {
            $push: '$$ROOT'
          }
        }
      },
      {
        $project: {
          pages: [{totalPages: '$totalMatchs'}],
          filtered: '$results'
        }
      }
    ]
    return collection
    .aggregate([...aggregateQuery,...standardMongoDBQuery], { allowDiskUse: true })
    .toArray()
    .then((result) => {
      return result;
    })
    .catch(() => {
        return collection.aggregate([...aggregateQuery,...awsDocumentDBQuery], { allowDiskUse: true })
        .toArray()
        .then((result) => {
          result[0].pages[0].totalPages =  Math.ceil(result[0].pages[0].totalPages / options.limit);
          return result;
        })
    });
    
  };

  const getOverview = async (collection) => {
    const results = await collection
      .aggregate([
        {
          $group: {
            _id: "$name",
            displayName: { $first: "$name" },
            meta: {
              $addToSet: {
                type: "$type",
                priority: "$priority",
                repeatInterval: "$repeatInterval",
                repeatTimezone: "$repeatTimezone",
              },
            },
            total: { $sum: 1 },
            running: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$lastRunAt",
                      { $gt: ["$lastRunAt", "$lastFinishedAt"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            scheduled: {
              $sum: {
                $cond: [
                  {
                    $and: ["$nextRunAt", { $gte: ["$nextRunAt", new Date()] }],
                  },
                  1,
                  0,
                ],
              },
            },
            queued: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$nextRunAt",
                      { $gte: [new Date(), "$nextRunAt"] },
                      { $gte: ["$nextRunAt", "$lastFinishedAt"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completed: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$lastFinishedAt",
                      { $gt: ["$lastFinishedAt", "$failedAt"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            failed: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$lastFinishedAt",
                      "$failedAt",
                      { $eq: ["$lastFinishedAt", "$failedAt"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            repeating: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$repeatInterval",
                      { $ne: ["$repeatInterval", null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray();
    const states = {
      total: 0,
      running: 0,
      scheduled: 0,
      queued: 0,
      completed: 0,
      failed: 0,
      repeating: 0,
    };
    const totals = { displayName: "All Jobs", ...states };

    for (const job of results) {
      for (const state of Object.keys(states)) {
        totals[state] += job[state];
      }
    }

    results.unshift(totals);
    return results;
  };

  const api = async function (
    job,
    state,
    {
      query: q,
      property,
      isObjectId,
      query2: q2,
      property2,
      isObjectId2,
      query3: q3,
      property3,
      isObjectId3,
      skip,
      limit,
      collection,
    }
  ) {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }

    limit = Number.parseInt(limit, 10) || 200;
    skip = Number.parseInt(skip, 10) || 0;

    // Resolve before the parallel calls so a bad name can't leave a rejection unhandled.
    const target = resolveCollection(collection);

    const [overview, jobs] = await Promise.all([
      getOverview(target),
      getJobs(job, state, {
        collection: target,
        query: q,
        property,
        isObjectId,
        query2: q2,
        property2,
        isObjectId2,
        query3: q3,
        property3,
        isObjectId3,
        skip,
        limit,
      }),
    ]);
    const apiResponse = {
      overview,
      jobs: jobs[0].filtered,
      totalPages: jobs[0].pages[0] ? jobs[0].pages[0].totalPages : 0,
    };
    apiResponse.title = options.title || "Agendash";
    apiResponse.currentRequest = {
      title: options.title || "Agendash",
      job: job || "All Jobs",
      state,
    };
    apiResponse.collection = collection || liveCollection().collectionName;
    apiResponse.readOnly = !isLive(collection);
    return apiResponse;
  };

  const requeueJobs = async (jobIds, collectionName) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }

    const collection = resolveCollection(collectionName);
    const jobs = await collection
      .find({
        _id: { $in: jobIds.map((jobId) => new ObjectId(jobId)) },
      })
      .toArray();
    if (jobs.length === 0) {
      throw clientError("Job not found");
    }

    for (const job of jobs) {
      const newJob = agenda.create(job.name, job.data);
      // eslint-disable-next-line no-await-in-loop
      await newJob.save();
    }

    return "Jobs create successfully";
  };

  const deleteJobs = async (jobIds, collectionName) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }
    assertLive(collectionName);

    return agenda.cancel({
      _id: { $in: jobIds.map((jobId) => new ObjectId(jobId)) },
    });
  };

  const createJob = (jobName, jobSchedule, jobRepeatEvery, jobData, collectionName) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }
    try {
      assertLive(collectionName);
    } catch (error) {
      return Promise.reject(error);
    }

    // @TODO: Need to validate user input.
    const job = agenda.create(jobName, jobData);
    if (jobSchedule && jobRepeatEvery) {
      job.repeatAt(jobSchedule);
      job.repeatEvery(jobRepeatEvery);
    } else if (jobSchedule) {
      job.schedule(jobSchedule);
    } else if (jobRepeatEvery) {
      job.repeatEvery(jobRepeatEvery);
    } else {
      return Promise.reject(new Error("Jobs not created"));
    }

    return job.save();
  };

  return {
    api,
    listCollections,
    requeueJobs,
    deleteJobs,
    createJob,
  };
};
