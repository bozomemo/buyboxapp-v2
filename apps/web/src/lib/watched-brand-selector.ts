/**
 * Whether a watched brand's selector can actually be swept, in the operator's words — or `null`.
 *
 * Checked on create and on edit. Hepsiburada needs a search term as a fallback when
 * its optional public brand page is unavailable (api-references §2.13).
 */
export function watchedBrandSelectorProblem(
  marketplaceCode: string,
  brandRef: string | null,
  searchTerm: string | null,
): string | null {
  if (!brandRef && !searchTerm) {
    return 'Marka id’si veya arama terimi gerekli — en az biri olmadan tarama yapılamaz.';
  }
  if (marketplaceCode === 'hepsiburada' && !searchTerm) {
    return 'Hepsiburada marka sayfasına ulaşılamadığında taramaya devam edebilmek için bir arama terimi girin.';
  }
  return null;
}
