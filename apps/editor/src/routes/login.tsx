import { createFileRoute } from "@tanstack/react-router";
import { Login } from "../auth/login.js";

export const Route = createFileRoute("/login")({
  staticData: { isPublic: true },
  component: Login,
});
