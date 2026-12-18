import { Router, type IRouter } from "express";

const router: IRouter = Router();

// GET /api/me — returns the trusted operator context derived from the verified
// Clerk session. The frontend uses this (never client-side state) to decide
// which actions to render.
router.get("/me", (req, res) => {
  const op = req.operator;
  if (!op) {
    res.status(401).json({ error: "unauthorized", message: "Autenticação necessária." });
    return;
  }
  res.json({
    id: op.id,
    email: op.email,
    role: op.role,
    isActive: op.isActive,
  });
});

export default router;
