import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

// Everyone lands on Home; /home sends signed-out visitors to /sign-in. (On the committee site the
// proxy sends "/" to /overview first; see modules/access/hostRouting.) The redirect is request-time
// so the build does not try to prerender it.
async function GoHome(): Promise<null> {
  await connection();
  redirect("/home");
}

export default function Root() {
  return (
    <Suspense fallback={null}>
      <GoHome />
    </Suspense>
  );
}
