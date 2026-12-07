"use strict";
const semver = require("semver");
const { ObjectId } = require("mongodb"); // We rely on the Agenda's "mongodb", thus our package.json lists "*" as required version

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

    const collection = agenda._collection.collection || agenda._collection;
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
    .aggregate([...aggregateQuery,...standardMongoDBQuery])
    .toArray()
    .then((result) => {
      return result;
    })
    .catch((error) => { 
        return collection.aggregate([...aggregateQuery,...awsDocumentDBQuery])
        .toArray()
        .then((result) => {
          result[0].pages[0].totalPages =  Math.ceil(result[0].pages[0].totalPages / options.limit);
          return result;
        })
        .catch((error) => {
          return error;
        })
     
     
    });
    
  };

  const getOverview = async () => {
    const collection = agenda._collection.collection || agenda._collection;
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
    }
  ) {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }

    limit = Number.parseInt(limit, 10) || 200;
    skip = Number.parseInt(skip, 10) || 0;

    const [overview, jobs] = await Promise.all([
      getOverview(),
      getJobs(job, state, {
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
    return apiResponse;
  };

  const requeueJobs = async (jobIds) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }

    const collection = agenda._collection.collection || agenda._collection;
    const jobs = await collection
      .find({
        _id: { $in: jobIds.map((jobId) => new ObjectId(jobId)) },
      })
      .toArray();
    if (jobs.length === 0) {
      throw new Error("Job not found");
    }

    for (const job of jobs) {
      const newJob = agenda.create(job.name, job.data);
      // eslint-disable-next-line no-await-in-loop
      await newJob.save();
    }

    return "Jobs create successfully";
  };

  const deleteJobs = (jobIds) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
    }

    return agenda.cancel({
      _id: { $in: jobIds.map((jobId) => new ObjectId(jobId)) },
    });
  };

  const createJob = (jobName, jobSchedule, jobRepeatEvery, jobData) => {
    if (!agenda) {
      return Promise.reject(new Error("Agenda instance is not ready"));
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
    requeueJobs,
    deleteJobs,
    createJob,
  };
};
