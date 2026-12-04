export type Locale = "az" | "ru" | "en";
export type GuideListItem = {
  id: string;
  property_id: string;
  title: string;
  stable_slug: string;
  guide_index_slug?: string;
  published_version?: number | null;
  default_locale: Locale;
  classification: "general_public" | "safety_public" | "guest_private";
};

export function guideRequestError(status: number): string {
  if (status === 401) return "Sessiyanız bitib. Yenidən daxil olun.";
  if (status === 403) return "Bu əməliyyat üçün ev üzrə icazə və aktiv abunə lazımdır.";
  if (status === 404) return "Təlimat tapılmadı və ya bu evə çıxışınız yoxdur.";
  if (status === 409) return "Qaralama başqa yerdə dəyişib. Saxlamazdan əvvəl son versiyanı açın.";
  if (status === 400 || status === 422) return "Başlığı, blokları və seçdiyiniz media sahələrini yoxlayın.";
  if (status === 429) return "Bir qədər gözləyib təkrar cəhd edin.";
  return "Sorğunun nəticəsi alınmadı. Bağlantını yoxlayın və yenidən cəhd edin.";
}
