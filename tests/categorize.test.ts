import { describe, expect, it } from "vitest";
import { categorise, MIN_RELEVANCE } from "@/lib/news/categorize";

describe("categorise", () => {
  it("classifies a KPR interest-rate story as financing", () => {
    const result = categorise({
      title: "BI Tahan Suku Bunga, Bunga KPR Berpotensi Turun",
      description: "Keputusan Bank Indonesia memengaruhi cicilan kredit rumah dan uang muka.",
    });
    expect(result.category).toBe("kpr-financing");
    expect(result.isRelevant).toBe(true);
    expect(result.relevanceScore).toBeGreaterThanOrEqual(MIN_RELEVANCE);
  });

  it("classifies a subsidy programme as government policy", () => {
    const result = categorise({
      title: "Pemerintah Tambah Kuota Rumah Subsidi FLPP Tahun Depan",
      description: "Kementerian PUPR menambah kuota program perumahan rakyat.",
    });
    expect(result.category).toBe("government-housing-policy");
    expect(result.isRelevant).toBe(true);
  });

  it("classifies a price story as affordability", () => {
    const result = categorise({
      title: "Harga Rumah di Jakarta Naik, Daya Beli Masyarakat Jadi Sorotan",
      description: "Indeks harga properti menunjukkan kenaikan dibanding tahun lalu.",
    });
    expect(result.category).toBe("property-prices-affordability");
  });

  it("classifies a residential development story as trends", () => {
    const result = categorise({
      title: "Tren Apartemen Kecil Makin Diminati Anak Muda",
      description: "Pengembang mulai membangun unit hunian compact di pusat kota.",
    });
    expect(result.category).toBe("residential-housing-trends");
  });

  it("marks an unrelated article as not relevant", () => {
    const result = categorise({
      title: "Harga Cabai Merah Naik Jelang Akhir Tahun",
      description: "Cuaca buruk menyebabkan pasokan cabai berkurang di pasar tradisional.",
    });
    expect(result.isRelevant).toBe(false);
    expect(result.relevanceScore).toBeLessThan(MIN_RELEVANCE);
  });

  it("does not treat a passing mention of 'tanah' as property news", () => {
    const result = categorise({
      title: "Kecelakaan Kerja di Proyek Jalan",
      description: "Seorang pekerja terluka saat menggali tanah di lokasi konstruksi.",
    });
    expect(result.relevanceScore).toBeLessThan(60);
  });

  it("is deterministic — the same input always yields the same score", () => {
    const input = {
      title: "KPR Subsidi Makin Mudah untuk Pembeli Rumah Pertama",
      description: "Skema baru menurunkan uang muka bagi generasi muda.",
    };
    expect(categorise(input)).toEqual(categorise(input));
  });

  it("returns a relevance score inside 0..100", () => {
    const result = categorise({
      title: "KPR KPR KPR Rumah Rumah Properti Properti Apartemen Subsidi DP Cicilan",
      description: "KPR rumah properti apartemen subsidi uang muka cicilan daya beli",
    });
    expect(result.relevanceScore).toBeGreaterThanOrEqual(0);
    expect(result.relevanceScore).toBeLessThanOrEqual(100);
  });
});
