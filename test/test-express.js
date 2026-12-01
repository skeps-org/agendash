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

    agenda._collection.count({}, null, (error, result) => {
      t.falsy(error);
      if (result !== 1) {
        throw new Error("Expected one document in database");
      }
    });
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
const archiveApp = express();
archiveApp.use(
  "/",
  require("../app")(agenda, {
    collectionPattern: /^agendash-test-collection_archive_\d{4}(_\d{2}){5}$/,
  })
);
const archiveRequest = supertest(archiveApp);

test.serial("GET /api/collections lists live and matching archives", async (t) => {
  const db = agenda._mdb.admin ? agenda._mdb : agenda._mdb.db;
  await db.collection(archiveName).deleteMany({});
  await db.collection(archiveName).insertOne({ name: "Archived Job" });

  const response = await archiveRequest.get("/api/collections");

  t.is(response.body.live, "agendash-test-collection");
  t.deepEqual(response.body.collections, [
    "agendash-test-collection",
    archiveName,
  ]);
});

test.serial("GET /api?collection= reads an archive as read-only", async (t) => {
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

  const noPattern = await request.get(`/api?collection=${archiveName}`);
  t.is(noPattern.status, 400);
});

test.serial("requeue from an archive creates a live job", async (t) => {
  const db = agenda._mdb.admin ? agenda._mdb : agenda._mdb.db;
  const [archived] = await db.collection(archiveName).find({}).toArray();

  const response = await archiveRequest
    .post("/api/jobs/requeue")
    .set("X-Agendash-Collection", archiveName)
    .send({ jobIds: [archived._id] });

  t.is(response.status, 200);
  t.is(await agenda._collection.count({ name: "Archived Job" }, null), 1);
  t.is(await db.collection(archiveName).countDocuments({}), 1);
});

test.serial("delete is rejected while an archive is selected", async (t) => {
  const job = await agenda.create("Test Job", {}).schedule("in 4 minutes").save();

  const response = await archiveRequest
    .post("/api/jobs/delete")
    .set("X-Agendash-Collection", archiveName)
    .send({ jobIds: [job.attrs._id] });

  t.is(response.status, 404);
  t.is(await agenda._collection.count({}, null), 1);
});
