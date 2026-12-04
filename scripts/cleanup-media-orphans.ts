#!/usr/bin/env node
import { cleanupExpiredMedia } from "../src/modules/media/supabase-media-cleanup.ts";

try {
  const result = await cleanupExpiredMedia();
  console.log(JSON.stringify(result));
  if (result.retryable > 0) process.exitCode = 1;
} catch {
  console.error("Media cleanup failed before completing its batch.");
  process.exitCode = 1;
}
