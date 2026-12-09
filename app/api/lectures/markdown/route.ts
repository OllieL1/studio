/** Purpose: download one lecture's typed notes (`?id=` the lecture) as a markdown file, beside the PDF export. */
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { toISODate } from "@/lib/dates";
import { fileSlug, noteMarkdown } from "@/lib/noteExport";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return new Response("No lecture id given.", { status: 400 });

  const lecture = await db.task.findUnique({ where: { id }, select: { title: true, notesMd: true } });
  if (!lecture) return new Response(`No lecture with id ${id}.`, { status: 404 });

  const filename = `${fileSlug(lecture.title) || "lecture"}-${toISODate(new Date())}.md`;
  return new Response(noteMarkdown(lecture.title, lecture.notesMd ?? ""), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
