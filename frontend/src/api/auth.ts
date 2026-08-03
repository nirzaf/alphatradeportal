import { request } from "./client";
import type { LoginResponse, User } from "@/types";

export function login(email: string, password: string) {
  return request<LoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function getMe() {
  return request<User>("/auth/me");
}
