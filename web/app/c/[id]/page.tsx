import { notFound } from "next/navigation";
import Detail from "./client";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,18}$/.test(id) || id === "0") notFound();
  return <Detail id={id} />;
}
