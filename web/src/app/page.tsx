import { redirect } from 'next/navigation';

// Everyone lands on Home; /home sends signed-out visitors to /sign-in.
export default function Root() {
  redirect('/home');
}
