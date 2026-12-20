import { z } from "zod";
import {
  isoDateStringSchema,
  passwordSchema,
  serverPasswordSchema,
  userRoleSchema,
  usernameSchema,
  uuidSchema,
} from "./common.js";

export const userPublicSchema = z.object({
  id: uuidSchema,
  username: usernameSchema,
  role: userRoleSchema,
  createdAt: isoDateStringSchema,
  avatarClosedUrl: z.string().min(1).nullable().optional(),
  avatarOpenUrl: z.string().min(1).nullable().optional(),
});
export type UserPublic = z.infer<typeof userPublicSchema>;

export const updateProfileRequestSchema = z.object({
  username: usernameSchema,
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const updateProfileResponseSchema = z.object({
  user: userPublicSchema,
});
export type UpdateProfileResponse = z.infer<typeof updateProfileResponseSchema>;

export const registerRequestSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  serverPassword: serverPasswordSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authResponseSchema = z.object({
  token: z.string().min(16),
  expiresAt: isoDateStringSchema,
  user: userPublicSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const meResponseSchema = z.object({
  user: userPublicSchema,
  serverVersion: z.string().min(1),
  latestClientVersion: z.string().min(1),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const logoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

export const changeServerPasswordRequestSchema = z.object({
  newServerPassword: serverPasswordSchema,
});
export type ChangeServerPasswordRequest = z.infer<
  typeof changeServerPasswordRequestSchema
>;

export const changeServerPasswordResponseSchema = z.object({
  ok: z.literal(true),
  updatedAt: isoDateStringSchema,
});
export type ChangeServerPasswordResponse = z.infer<
  typeof changeServerPasswordResponseSchema
>;
