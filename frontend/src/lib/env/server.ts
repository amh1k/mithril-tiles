import "server-only";

import { z } from "zod";

const httpUrl = z
  .url()
  .refine(
    (value) => ["http:", "https:"].includes(new URL(value).protocol),
    "must use http:// or https://",
  );

const emptyToUndefined = (value: unknown) => (value === "" ? undefined : value);

const serverEnvSchema = z.object({
  BACKEND_API_URL: httpUrl,
  APP_ORIGIN: httpUrl,
  BFF_SHARED_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(
        /^[\x21-\x7e]{32,}$/,
        "must be at least 32 printable ASCII characters without spaces",
      )
      .optional(),
  ),
  CLIENT_IP_HEADER: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9-]+$/, "must be a single HTTP header name")
      .optional(),
  ),
});

export const serverEnv = serverEnvSchema.parse({
  BACKEND_API_URL: process.env.BACKEND_API_URL,
  APP_ORIGIN: process.env.APP_ORIGIN,
  BFF_SHARED_SECRET: process.env.BFF_SHARED_SECRET,
  CLIENT_IP_HEADER: process.env.CLIENT_IP_HEADER,
});
