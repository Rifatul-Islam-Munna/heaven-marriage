import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import PurchaseHistory from "@/components/custom/profile/PurchaseHistory";
import { privateMetadata } from "@/lib/seo";

export const metadata = { ...privateMetadata, title: "Purchase history | Niqaha" };
export const dynamic = "force-dynamic";

export default async function PurchaseHistoryPage() {
  if (!(await cookies()).get("access_token")?.value)
    redirect("/login?next=%2Fprofile%2Fpurchase-history");
  return <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5 p-4 sm:p-6">
    <Link href="/profile" className="inline-flex w-fit items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary">
      <ArrowLeft className="size-4" aria-hidden="true" />Back to dashboard
    </Link>
    <PurchaseHistory />
  </div>;
}
