import { publicPageManagement } from "@/modules/publishing/public-page-management";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return publicPageManagement(request, (await params).id, "settings");
}

export async function PATCH(request: Request, { params }: Context) {
  return publicPageManagement(request, (await params).id, "update");
}
