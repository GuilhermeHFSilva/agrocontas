import { Router } from "express";
import { ragController } from "../controllers/ragController";

const ragRoutes = Router();

ragRoutes.post("/query", (req, res) => ragController.query(req, res));
ragRoutes.post("/reindex", (req, res) => ragController.reindex(req, res));

export { ragRoutes };
