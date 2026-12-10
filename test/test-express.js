const test = require("ava");
const supertest = require("supertest");
const express = require("express");
let Agenda = require("agenda");
Agenda = Agenda.Agenda || Agenda;

const agenda = new Agenda().database(
  "mongodb://127.0.0.1/agendash-test-db",
  "agendash-test-collection",
  { useUnifiedTopology: true }
);

const app = express();
app.use("/", require("../app")(agenda));

const request = supertest(app);

test.before.cb((t) => {
  agenda.on("ready", () => {
    t.end();
  });
});

test.beforeEach(async () => {
  await agenda._collection.deleteMany({}, null);
});

test.serial(
  "GET /api with no jobs should return the correct overview",
  async (t) => {
    const response = await request.get("/api?limit=200&skip=0");

    t.is(response.body.overview[0].displayName, "All Jobs");
    t.is(response.body.jobs.length, 0);
  }
);

test.serial(
  "POST /api/jobs/create should confirm the job exists",
  async (t) => {
    const response = await request
      .post("/api/jobs/create")
      .send({
        jobName: "Test Job",
        jobSchedule: "in 2 minutes",
        jobRepeatEvery: "",
        jobData: {},
      })
      .set("Accept", "application/json");

    t.true("created" in response.body);

    t.is(await agenda._collection.count({}, null), 1);
  }
);

test.serial("POST /api/jobs/delete should delete the job", async (t) => {
  const job = await agenda
    .create("Test Job", {})
    .schedule("in 4 minutes")
    .save();

  const response = await request
    .post("/api/jobs/delete")
    .send({
      jobIds: [job.attrs._id],
    })
    .set("Accept", "application/json");

  t.true("deleted" in response.body);

  const count = await agenda._collection.count({}, null);
  t.is(count, 0);
});

test.serial("POST /api/jobs/requeue should requeue the job", async (t) => {
  const job = await agenda
    .create("Test Job", {})
    .schedule("in 4 minutes")
    .save();

  const response = await request
    .post("/api/jobs/requeue")
    .send({
      jobIds: [job.attrs._id],
    })
    .set("Accept", "application/json");

  t.false("newJobs" in response.body);

  const count = await agenda._collection.count({}, null);
  t.is(count, 2);
});

const archiveName = "agendash-test-collection_archive_2026_01_01_00_00_00";
const archivePattern = /^agendash-test-collection_archive_\d{4}(_\d{2}){5}$/;
const archiveApp = express();
archiveApp.use("/", require("../app")(agenda, { collectionPattern: archivePattern }));
const archiveRequest = supertest(archiveApp);

const testDb = () => (agenda._mdb.admin ? agenda._mdb : agenda._mdb.db);

const seedArchive = async () => {
  await testDb().collection(archiveName).deleteMany({});
  await testDb().collection(archiveName).insertOne({ name: "Archived Job" });
};

test.after.always(async () => {
  await testDb().collection(archiveName).drop().catch(() => {});
});

test.serial("GET /api/collections lists live and matching archives", async (t) => {
  await seedArchive();

  const response = await archiveRequest.get("/api/collections");

  t.is(response.body.live, "agendash-test-collection");
  t.deepEqual(response.body.collections, [
    "agendash-test-collection",
    archiveName,
  ]);
});

test.serial("GET /api/collections lists only the live collection without a pattern", async (t) => {
  const response = await request.get("/api/collections");
  t.deepEqual(response.body.collections, ["agendash-test-collection"]);
});

test.serial("GET /api?collection= reads an archive as read-only", async (t) => {
  await seedArchive();

  const response = await archiveRequest.get(
    `/api?limit=200&skip=0&collection=${archiveName}`
  );

  t.true(response.body.readOnly);
  t.is(response.body.jobs.length, 1);
  t.is(response.body.jobs[0].job.name, "Archived Job");
});

test.serial("GET /api rejects collections outside the pattern", async (t) => {
  const response = await archiveRequest.get("/api?collection=system.users");
  t.is(response.status, 400);
  t.regex(response.body.message, /Collection not allowed/);

  const noPattern = await request.get(`/api?collection=${archiveName}`);
  t.is(noPattern.status, 400);
});

test.serial("GET /api rejects an array-valued collection param", async (t) => {
  await seedArchive();

  const response = await archiveRequest.get(
    `/api?collection[]=${archiveName}`
  );
  t.is(response.status, 400);
});

test.serial("a pattern with the g flag matches on every request", async (t) => {
  await seedArchive();
  const globalApp = express();
  globalApp.use(
    "/",
    require("../app")(agenda, {
      collectionPattern: new RegExp(archivePattern.source, "g"),
    })
  );
  const globalRequest = supertest(globalApp);

  for (let i = 0; i < 3; i++) {
    const response = await globalRequest.get(`/api?collection=${archiveName}`);
    t.is(response.status, 200);
  }
});

test.serial("requeue from an archive creates a live job", async (t) => {
  await seedArchive();
  const [archived] = await testDb().collection(archiveName).find({}).toArray();

  const response = await archiveRequest
    .post("/api/jobs/requeue")
    .set("X-Agendash-Collection", archiveName)
    .send({ jobIds: [archived._id] });

  t.is(response.status, 200);
  t.is(await agenda._collection.count({ name: "Archived Job" }, null), 1);
  t.is(await testDb().collection(archiveName).countDocuments({}), 1);
});

test.serial("requeue with a collection outside the pattern is rejected", async (t) => {
  const response = await archiveRequest
    .post("/api/jobs/requeue")
    .set("X-Agendash-Collection", "system.users")
    .send({ jobIds: ["000000000000000000000000"] });

  t.is(response.status, 404);
  t.regex(response.body.message, /Collection not allowed/);
});

test.serial("unexpected errors return a generic message without driver details", async (t) => {
  const response = await archiveRequest
    .post("/api/jobs/requeue")
    .send({ jobIds: ["not-an-object-id"] });

  t.is(response.status, 404);
  t.deepEqual(response.body, { message: "Request failed" });
});

test.serial("delete is rejected while an archive is selected", async (t) => {
  const job = await agenda.create("Test Job", {}).schedule("in 4 minutes").save();

  const response = await archiveRequest
    .post("/api/jobs/delete")
    .set("X-Agendash-Collection", archiveName)
    .send({ jobIds: [job.attrs._id] });

  t.is(response.status, 404);
  t.regex(response.body.message, /read-only/);
  t.is(await agenda._collection.count({}, null), 1);
});

test.serial("create is rejected while an archive is selected", async (t) => {
  const response = await archiveRequest
    .post("/api/jobs/create")
    .set("X-Agendash-Collection", archiveName)
    .send({
      jobName: "Test Job",
      jobSchedule: "in 2 minutes",
      jobRepeatEvery: "",
      jobData: {},
    });

  t.is(response.status, 400);
  t.is(await agenda._collection.count({}, null), 0);
});
