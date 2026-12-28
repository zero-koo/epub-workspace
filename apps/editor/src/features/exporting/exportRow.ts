import type { api } from "@epub/backend/convex/_generated/api.js";
import type { FunctionReturnType } from "convex/server";

/** `exports.list` 의 한 줄. 최근 것부터 오고 밀려난 것은 없다. */
export type ExportRow = FunctionReturnType<typeof api.exports.list>[number];
type Progress = ExportRow["progress"];
export type Running = Extract<Progress, { status: "pending" | "packaging" | "validating" }>;
export type Done = Extract<Progress, { status: "done" }>;
export type Validation = Done["validation"];

const RUNNING: Record<Running["status"], string> = {
  pending: "차례를 기다리는 중",
  packaging: "책을 만드는 중",
  validating: "표준에 맞는지 확인하는 중",
};

export const isRunning = (progress: Progress): progress is Running =>
  Object.hasOwn(RUNNING, progress.status);

export const runningText = ({ status }: Running): string => RUNNING[status];
