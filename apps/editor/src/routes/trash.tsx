import { createFileRoute } from "@tanstack/react-router";
import { Trash } from "../features/trash/index.js";

export const Route = createFileRoute("/trash")({ component: Trash });
