// pnpm demo:seed — creates (or re-creates) the three fictional demo businesses, their
// documents and the guest login. Embeds the documents with EMBEDDING_MODEL.
import { bootstrap } from "../bootstrap.ts";
import { resetDemo } from "../services/demo.ts";

const { ctx, close } = await bootstrap(process.env, { inlineJobs: true });
try {
  await resetDemo(ctx);
  console.log(
    `Demo ready. Log in to the dashboard as ${ctx.env.DEMO_GUEST_EMAIL} with DEMO_GUEST_PASSWORD.`,
  );
} finally {
  await close();
}
