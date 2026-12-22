import { Router } from "express";

import { adminRouter } from "./admin.js";
import { catalogAdminRouter, catalogWriteRouter, publicRouter } from "./catalog.js";
import { customerRouter, paymentCallbackRouter } from "./customer.js";
import { operatorRouter } from "./operator.js";
import { userRouter } from "./user.js";
import { authenticate, requireRole } from "../middleware/auth.js";

export const api = Router();

api.get("/health", (_req, res) => {
  res.json({ success: true, data: { status: "ok", time: new Date().toISOString() } });
});

api.use(paymentCallbackRouter);
api.use(publicRouter);
api.use(catalogWriteRouter);
api.use("/admin", authenticate, requireRole("admin"), catalogAdminRouter);
api.use(userRouter);
api.use(customerRouter);
api.use(operatorRouter);
api.use(adminRouter);
