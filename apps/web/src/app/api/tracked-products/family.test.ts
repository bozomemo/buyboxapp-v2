import { describe, expect, it } from 'vitest';
import { familyChoices } from './family';

const parent = 'HB00000ZOHP8';
const link = 'https://www.hepsiburada.com/acana-first-feast-pm-' + parent;
const sku = 'HBV00000ZOHP9';
const card = { productId: parent, hasVariant: false, variantList: [{ sku, name: '1,8 kg' }] };

describe('Hepsiburada aile bağlantısı', () => {
  it('yalnızca aynı ailede doğrulanan tek varyantı otomatik seçer', () => {
    expect(familyChoices(link, parent, [card, { ...card, productId: 'OTHER' }], [])).toEqual({
      confirmedSingle: true,
      choices: [{ sku, label: '1,8 kg', url: link.replace('-pm-' + parent, '-p-' + sku) }],
    });
  });

  it('katalog ve takip listesindeki SKU’ları tekilleştirir ve farklı adayları kullanıcıya bırakır', () => {
    const result = familyChoices(
      link,
      parent,
      [card],
      [
        { productRef: sku, label: 'Kayıtlı ürün' },
        { productRef: 'HBV2', label: '4 kg' },
      ],
    );
    expect(result.confirmedSingle).toBe(false);
    expect(result.choices.map((c) => c.sku)).toEqual([sku, 'HBV2']);
  });

  it('katalog eksikse veya aile birden fazla varyant bildiriyorsa otomatik eklemez', () => {
    expect(familyChoices(link, parent, [], []).choices).toEqual([]);
    expect(familyChoices(link, parent, [], [{ productRef: sku, label: null }]).confirmedSingle).toBe(false);
    expect(familyChoices(link, parent, [{ ...card, hasVariant: true }], []).confirmedSingle).toBe(false);
  });
});
