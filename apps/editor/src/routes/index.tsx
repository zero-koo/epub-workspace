import { createFileRoute } from "@tanstack/react-router";
import { Library } from "../features/library/index.js";

export const Route = createFileRoute("/")({ component: Library });
