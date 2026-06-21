"use client";

import { useState } from "react";

import { Button } from "@acme/ui/button";

import { authClient } from "~/auth/client";

type Status = "idle" | "sending" | "sent" | "error";

export function MagicLinkForm() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");

  if (status === "sent") {
    return (
      <p className="text-center text-lg">
        Check your email for a sign-in link. (In dev, it's logged to the server
        console.)
      </p>
    );
  }

  return (
    <form
      className="flex w-full max-w-sm flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setStatus("sending");
        const res = await authClient.signIn.magicLink({
          email,
          callbackURL: "/",
        });
        setStatus(res.error ? "error" : "sent");
      }}
    >
      <input
        type="email"
        required
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="border-input bg-background text-foreground rounded-md border px-3 py-2 text-lg"
      />
      <Button type="submit" size="lg" disabled={status === "sending"}>
        {status === "sending" ? "Sending…" : "Send magic link"}
      </Button>
      {status === "error" && (
        <p className="text-destructive text-center text-sm">
          Something went wrong — try again.
        </p>
      )}
    </form>
  );
}
