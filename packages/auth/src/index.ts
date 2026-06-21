import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink, oAuthProxy } from "better-auth/plugins";

import { db } from "@acme/db/client";

export function initAuth<
  TExtraPlugins extends BetterAuthPlugin[] = [],
>(options: {
  baseUrl: string;
  productionUrl: string;
  secret: string | undefined;
  /**
   * Delivers a magic-link sign-in URL to the user. Defaults to logging it to the
   * server console (handy in dev — no email setup needed). In production, pass an
   * implementation that actually sends an email (e.g. Cloudflare Email Sending).
   */
  sendMagicLink?: (params: {
    email: string;
    url: string;
  }) => Promise<void> | void;
  extraPlugins?: TExtraPlugins;
}) {
  const sendMagicLink =
    options.sendMagicLink ??
    (({ email, url }) => {
      console.log(`\n🔗 Magic link for ${email}:\n${url}\n`);
    });

  const config = {
    database: drizzleAdapter(db, {
      provider: "pg",
    }),
    baseURL: options.baseUrl,
    secret: options.secret,
    plugins: [
      oAuthProxy({
        productionURL: options.productionUrl,
      }),
      expo(),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          await sendMagicLink({ email, url });
        },
      }),
      ...(options.extraPlugins ?? []),
    ],
    trustedOrigins: ["expo://"],
    onAPIError: {
      onError(error, ctx) {
        console.error("BETTER AUTH API ERROR", error, ctx);
      },
    },
  } satisfies BetterAuthOptions;

  return betterAuth(config);
}

export type Auth = ReturnType<typeof initAuth>;
export type Session = Auth["$Infer"]["Session"];
