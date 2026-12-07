import type { Metadata } from "next";
import { EmailsTable } from "@/components/Emails";
import { Card, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { EmailRow } from "@/lib/types";

export const metadata: Metadata = { title: "Emails" };

export default async function Emails() {
  const { emails } = await api<{ emails: EmailRow[] }>("/v1/admin/emails?limit=100");
  const failed = emails.filter((email) => email.status === "failed").length;
  return (
    <>
      <PageHeader
        title="Emails"
        lead="The latest 100 emails the platform tried to send to customers. The content is not stored, only what was sent, to whom and whether it worked."
      />
      {failed > 0 && (
        <p role="alert" className="mb-5 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
          {failed} of these {failed === 1 ? "email" : "emails"} could not be sent. The reason is shown on each row.
        </p>
      )}
      <Card>
        <EmailsTable emails={emails} />
      </Card>
    </>
  );
}
