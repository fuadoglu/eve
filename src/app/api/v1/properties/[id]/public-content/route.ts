import { publicPageManagement } from "@/modules/publishing/public-page-management";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return publicPageManagement(request, (await params).id, "contentContext");
}

export async function PUT(request: Request, { params }: Context) {
  return publicPageManagement(request, (await params).id, "save");
}
