import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { landingPath } from "@/modules/identity/viewer";

// Everyone lands on Home; /home sends signed-out visitors to /sign-in. The one exception: a member approved moments
// ago lands once on the welcome page (/join/welcome), which then marks itself seen. /home itself never redirects there. (On the committee site the
// proxy sends "/" to /overview first; see modules/access/hostRouting.) The redirect is request-time
// so the build does not try to prerender it.
async function GoHome(): Promise<null> {
  await connection();
  redirect(await landingPath());
}

export default function Root() {
  return (
    <Suspense fallback={null}>
      <GoHome />
    </Suspense>
  );
}
