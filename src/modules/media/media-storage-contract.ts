export const MEDIA_BUCKETS = {
  public_property: "eve-public-property",
  public_guide: "eve-public-guide",
  private_guest: "eve-private-guest",
  private_receipt: "eve-private-receipt",
  private_inspection: "eve-private-inspection",
  private_task: "eve-private-task",
  private_inventory: "eve-private-inventory",
} as const;

export function publicPhotoObjectKey(mediaId: string): string {
  return `public-photo/${mediaId}`;
}
