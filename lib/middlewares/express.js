const path = require("path");
const express = require("express");
const bodyParser = require("body-parser");
const csp = require("../csp");

module.exports = (agendash) => {
  const { api, listCollections, requeueJobs, deleteJobs, createJob } = agendash;
  const app = express();
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: false }));

  app.use((req, res, next) => {
    res.header("Content-Security-Policy", csp);
    next();
  });

  app.use("/", express.static(path.join(__dirname, "../../public")));

  app.get("/api/collections", async (request, response) => {
    try {
      response.json(await listCollections());
    } catch (error) {
      response.status(400).json(errorBody(error));
    }
  });

  // Send only messages of validation errors; log anything else instead of leaking driver details.
  const errorBody = (error) => {
    if (error && error.expose) return { message: error.message };
    console.error("agendash:", error);
    return { message: "Request failed" };
  };

  // The UI sends the selected collection in this header on mutations.
  const selectedCollection = (request) => request.get("x-agendash-collection");

  app.get("/api", async (request, response) => {
    try {
      const {
        job,
        state,
        skip,
        limit,
        q,
        property,
        isObjectId,
        q2,
        property2,
        isObjectId2,
        q3,
        property3,
        isObjectId3,
        collection,
      } = request.query;
      const apiResponse = await api(job, state, {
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
      });
      response.json(apiResponse);
    } catch (error) {
      response.status(400).json(errorBody(error));
    }
  });

  app.post("/api/jobs/requeue", async (request, response) => {
    try {
      const newJobs = await requeueJobs(request.body.jobIds, selectedCollection(request));
      response.send(newJobs);
    } catch (error) {
      response.status(404).json(errorBody(error));
    }
  });

  app.post("/api/jobs/delete", async (request, response) => {
    try {
      const deleted = await deleteJobs(request.body.jobIds, selectedCollection(request));
      if (deleted) {
        response.json({ deleted: true });
      } else {
        response.json({ message: "Jobs not deleted" });
      }
    } catch (error) {
      response.status(404).json(errorBody(error));
    }
  });

  app.post("/api/jobs/create", async (request, response) => {
    try {
      await createJob(
        request.body.jobName,
        request.body.jobSchedule,
        request.body.jobRepeatEvery,
        request.body.jobData,
        selectedCollection(request)
      );
      response.json({ created: true });
    } catch (error) {
      response.status(400).json(errorBody(error));
    }
  });

  return app;
};
