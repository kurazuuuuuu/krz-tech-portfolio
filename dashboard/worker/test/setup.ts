import { applyD1Migrations, type D1Migration, env } from "cloudflare:test";
import { beforeEach } from "vitest";

const { TEST_MIGRATIONS } = env as unknown as { TEST_MIGRATIONS: D1Migration[] };
await applyD1Migrations(env.DB, TEST_MIGRATIONS);

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM block_visits"),
    env.DB.prepare("DELETE FROM visits"),
    env.DB.prepare("DELETE FROM revision_media"),
    env.DB.prepare("DELETE FROM published"),
    env.DB.prepare("DELETE FROM publish_events"),
    env.DB.prepare("DELETE FROM revisions"),
    env.DB.prepare("DELETE FROM posts"),
    env.DB.prepare("DELETE FROM media"),
    env.DB.prepare("DELETE FROM redirects"),
    env.DB.prepare("DELETE FROM api_tokens"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM challenges"),
    env.DB.prepare("DELETE FROM passkeys"),
    env.DB.prepare("DELETE FROM settings"),
    env.DB.prepare("DELETE FROM rate_limits"),
  ]);
  await env.DB.prepare("DELETE FROM sqlite_sequence WHERE name = 'publish_events'").run();
  const objects = await env.MEDIA.list();
  if (objects.objects.length) {
    await env.MEDIA.delete(objects.objects.map((object) => object.key));
  }
});
