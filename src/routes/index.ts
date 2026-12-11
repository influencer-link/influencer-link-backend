import { Router } from "express";
import { tryAuthenticateJwt } from "../middleware/index.js";
import { brandRouter } from "../brand/index.js";
import { influencerRouter } from "../influencer/index.js";
import { socialRouter } from "../social/index.js";
import { adminRouter } from "../admin/index.js";
import { getPrisma } from "../utils/prisma.js";

export const apiRouter = Router();

apiRouter.use(tryAuthenticateJwt);

apiRouter.use("/influencers", influencerRouter);
apiRouter.use("/brands", brandRouter);
apiRouter.use("/admin", adminRouter);
apiRouter.use("/social", socialRouter);
