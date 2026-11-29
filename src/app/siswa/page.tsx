import { requireRole } from "@/lib/server-auth";
import SiswaDashboardClient from "./SiswaDashboardClient";

export default async function SiswaDashboardPage() {
  const profile = await requireRole(["siswa"]);

  return (
    <SiswaDashboardClient
      studentName={profile.nama}
      username={profile.username}
      className={profile.classes?.nama || null}
    />
  );
}
