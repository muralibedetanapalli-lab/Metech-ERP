import { SESSION_COOKIE } from "@/server/auth/jwt";

/**
 * Sign out with a plain form post (not a server action), so it works from a page loaded before a new version
 * was deployed, or while the app is still waking up: clears the session cookie and goes to the sign-in page.
 */
export async function POST() {
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/login",
      "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
      "Cache-Control": "no-store",
    },
  });
}
