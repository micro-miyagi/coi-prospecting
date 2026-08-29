import { Router, type IRouter } from "express";
import healthRouter from "./health";
import publicEntitiesRouter from "./public-entities";
import recordsRequestsRouter from "./records-requests";

const router: IRouter = Router();

router.use(healthRouter);
router.use(publicEntitiesRouter);
router.use(recordsRequestsRouter);

export default router;
