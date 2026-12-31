import { hasSessionCookie } from "@/lib/session-cookie";
import JoinCardLoading from "../components/JoinCardLoading";

export default async function Loading() {
  return <JoinCardLoading isSignedIn={await hasSessionCookie()} />;
}
