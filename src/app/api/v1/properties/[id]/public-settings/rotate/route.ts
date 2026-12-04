import { publicPageManagement } from "@/modules/publishing/public-page-management";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return publicPageManagement(request, (await params).id, "rotate");
}
