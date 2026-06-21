import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { nextCookies } from "better-auth/next-js";

import { initAuth } from "@acme/auth";

import { env } from "~/env";

/** The Cloudflare Email Sending binding (see send_email in wrangler.jsonc). */
interface EmailBinding {
  send(message: {
    to: string;
    from: { email: string; name: string };
    subject: string;
    html: string;
    text: string;
  }): Promise<unknown>;
}

const baseUrl =
  env.VERCEL_ENV === "production"
    ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
    : env.VERCEL_ENV === "preview"
      ? `https://${env.VERCEL_URL}`
      : "http://localhost:3000";

export const auth = initAuth({
  baseUrl,
  productionUrl: `https://${env.VERCEL_PROJECT_PRODUCTION_URL ?? "turbo.t3.gg"}`,
  secret: env.AUTH_SECRET,
  sendMagicLink: async ({ email, url }) => {
    // In dev we just log the link (no email setup needed). In production we send
    // a real email via the Cloudflare Email Sending binding.
    if (env.NODE_ENV !== "production") {
      console.log(`\n🔗 Magic link for ${email}:\n${url}\n`);
      return;
    }
    const emailBinding = (getCloudflareContext().env as { EMAIL?: EmailBinding })
      .EMAIL;
    if (!emailBinding) {
      console.error("EMAIL binding missing — cannot send magic link");
      return;
    }
    await emailBinding.send({
      to: email,
      from: { email: "noreply@sunbeamstudios.dev", name: "Sunbeam Studios" },
      subject: "Your sign-in link",
      html: `<p>Click to sign in:</p><p><a href="${url}">${url}</a></p><p>This link expires in 5 minutes.</p>`,
      text: `Click to sign in:\n${url}\n\nThis link expires in 5 minutes.`,
    });
  },
  extraPlugins: [nextCookies()],
});

export const getSession = cache(async () =>
  auth.api.getSession({ headers: await headers() }),
);
