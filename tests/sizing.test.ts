import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT_BY_AGE_GROUP, type FormatByAgeGroup } from "../src/competition-format";
import {
  computeTatamiSchedule,
  planCategories,
  type SchedulableCategory,
} from "../src/planning-generator";
import {
  GENERATOR_UNKNOWN_DURATION_SECONDS,
  buildSizingPanel,
  evaluateTatamiCount,
  projectCategories,
  recommendTatamiCount,
  toPlanningCategories,
  toSchedulableCategories,
  type SizingRegistration,
} from "../src/sizing";

const JOUR = new Date("2026-11-14T08:00:00Z").getTime();
const DEUX_HEURES = 2 * 3600 * 1000;

const POOL3 = { thirdPlaceMode: "pool3" } as const;
const SHARED = { thirdPlaceMode: "shared_bronze" } as const;

let compteur = 0;
function inscriptions(
  n: number,
  gabarit: Partial<SizingRegistration> & Pick<SizingRegistration, "ageGroup" | "weightClass">,
): SizingRegistration[] {
  return Array.from({ length: n }, () => ({
    registrationId: `r${++compteur}`,
    clubId: null,
    status: "paid",
    discipline: "gi" as const,
    belt: "blue" as const,
    gender: "male" as const,
    ...gabarit,
  }));
}

function troisCategoriesDeHuit(): SizingRegistration[] {
  return [
    ...inscriptions(8, { ageGroup: "Adulte", weightClass: "Pena" }),
    ...inscriptions(8, { ageGroup: "Adulte", weightClass: "Leve", belt: "white" }),
    ...inscriptions(8, { ageGroup: "U11", weightClass: "Pena", belt: "grey" }),
  ];
}

describe("projectCategories", () => {
  it("produit des catégories, leurs combats et leurs médailles SANS aucune ligne de base", () => {
    const projection = projectCategories(troisCategoriesDeHuit(), SHARED);
    expect(projection.categories).toHaveLength(3);
    expect(projection.categories.map((c) => c.fullname).sort()).toEqual([
      "Blanche - Adulte - Homme - Leve",
      "Bleue - Adulte - Homme - Pena",
      "Grise - U11 - Garçon - Pena",
    ]);
    expect(projection.categories.map((c) => c.realFightCount)).toEqual([7, 7, 7]);
    expect(projection.categories.map((c) => c.fightTimeSeconds)).toEqual([360, 300, 240]);
  });

  it("ne place QUE les inscriptions actives : un pré-inscrit n'entre dans aucune catégorie", () => {
    const rows = [
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" }),
      ...inscriptions(3, { ageGroup: "Adulte", weightClass: "Pena", status: "pre_registered" }),
      ...inscriptions(2, { ageGroup: "Adulte", weightClass: "Pena", status: "withdrawn" }),
      ...inscriptions(1, { ageGroup: "Adulte", weightClass: "Pena", status: "no_show" }),
    ];
    const projection = projectCategories(rows, SHARED);
    expect(projection.categories).toHaveLength(1);
    expect(projection.categories[0]?.competitorCount).toBe(4);
    expect(projection.breakdown).toEqual({
      active: 4,
      preRegistered: 3,
      noShow: 1,
      withdrawn: 2,
      countedTotal: 8,
      unknown: 0,
    });
  });

  it("groupe sur le tuple BRUT : deux vocabulaires font deux catégories, comme chez le générateur", () => {
    const rows = [
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" }),
      ...inscriptions(4, { ageGroup: "adult", weightClass: "Pena" }),
    ];
    const projection = projectCategories(rows, SHARED);
    expect(projection.categories).toHaveLength(2);
    expect(projection.categories.map((c) => c.ageGroup)).toEqual(["Adulte", "Adulte"]);
    expect(projection.categories.map((c) => c.fightTimeSeconds)).toEqual([360, 360]);
  });

  it("ÉCARTE et COMPTE ce qu'il ne sait pas nommer, sans jamais approximer une durée", () => {
    const rows = [
      ...inscriptions(2, { ageGroup: "Adulte", weightClass: "Pena" }),
      ...inscriptions(3, { ageGroup: "master", weightClass: "Pena" }),
      ...inscriptions(2, { ageGroup: "Adulte", weightClass: "500" }),
      ...inscriptions(1, { ageGroup: null, weightClass: "Pena" }),
      ...inscriptions(4, { ageGroup: "Juvénile", weightClass: "Pena", belt: "brown" }),
    ];
    const projection = projectCategories(rows, SHARED);
    expect(projection.categories).toHaveLength(1);
    expect(projection.rejections).toEqual({
      colonnesManquantes: 1,
      ageNonResolu: 3,
      classeNonResolue: 2,
      dureeInconnue: 4,
    });
  });

  it("sans unknownDurationSeconds, une durée inconnue reste écartée et dureeParDefaut vaut 0", () => {
    const rows = [
      ...inscriptions(3, { ageGroup: "U11", weightClass: "Pena", belt: "white" }),
      ...inscriptions(2, { ageGroup: "U11", weightClass: "Pena", belt: "grey" }),
    ];
    const projection = projectCategories(rows, SHARED);
    expect(projection.categories.map((c) => c.belt)).toEqual(["grey"]);
    expect(projection.rejections.dureeInconnue).toBe(3);
    expect(projection.dureeParDefaut).toBe(0);
  });

  it("avec unknownDurationSeconds, garde les durées inconnues à cette durée et les compte à part (CFJJB-567)", () => {
    const rows = [
      ...inscriptions(3, { ageGroup: "U11", weightClass: "Pena", belt: "white" }),
      ...inscriptions(2, { ageGroup: "U9", weightClass: "Pena", belt: "orange" }),
      ...inscriptions(2, { ageGroup: "U11", weightClass: "Pena", belt: "grey" }),
      ...inscriptions(2, { ageGroup: "Adulte", weightClass: "Pena" }),
      ...inscriptions(1, { ageGroup: "master", weightClass: "Pena" }),
    ];
    const projection = projectCategories(rows, {
      ...SHARED,
      unknownDurationSeconds: GENERATOR_UNKNOWN_DURATION_SECONDS,
    });
    const duree = new Map(projection.categories.map((c) => [c.belt, c.fightTimeSeconds]));
    expect(duree).toEqual(
      new Map([
        ["white", 300],
        ["orange", 300],
        ["grey", 240],
        ["blue", 360],
      ]),
    );
    expect(projection.categories.find((c) => c.belt === "white")?.competitorCount).toBe(3);
    expect(projection.dureeParDefaut).toBe(5);
    expect(projection.rejections).toEqual({
      colonnesManquantes: 0,
      ageNonResolu: 1,
      classeNonResolue: 0,
      dureeInconnue: 0,
    });
  });

  it("buildSizingPanel transmet unknownDurationSeconds : les combats gardés entrent dans le total", () => {
    const rows = inscriptions(4, { ageGroup: "U11", weightClass: "Leve", belt: "white" });
    const sans = buildSizingPanel(rows, {
      ...SHARED,
      bufferSeconds: 0,
      dayStartMs: JOUR,
      dayEndMs: JOUR + DEUX_HEURES,
    });
    const avec = buildSizingPanel(rows, {
      ...SHARED,
      bufferSeconds: 0,
      dayStartMs: JOUR,
      dayEndMs: JOUR + DEUX_HEURES,
      unknownDurationSeconds: GENERATOR_UNKNOWN_DURATION_SECONDS,
    });
    expect(sans.fightCount).toBe(0);
    expect(sans.projection.rejections.dureeInconnue).toBe(4);
    expect(avec.categoryCount).toBe(1);
    expect(avec.fightCount).toBeGreaterThan(0);
    expect(avec.totalFightSeconds).toBe(avec.fightCount * 300);
    expect(avec.projection.dureeParDefaut).toBe(4);
  });

  it("rend le format RÉELLEMENT appliqué, et le repli quand la poule est trop grosse", () => {
    const enPoule: FormatByAgeGroup = { ...DEFAULT_FORMAT_BY_AGE_GROUP, Adulte: "pools" };
    const petite = projectCategories(inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" }), {
      ...SHARED,
      formatTable: enPoule,
    });
    expect(petite.categories[0]?.appliedFormat).toBe("pools");
    expect(petite.categories[0]?.realFightCount).toBe(6);

    const grosse = projectCategories(inscriptions(8, { ageGroup: "Adulte", weightClass: "Pena" }), {
      ...SHARED,
      formatTable: enPoule,
    });
    expect(grosse.categories[0]?.requestedFormat).toBe("pools");
    expect(grosse.categories[0]?.appliedFormat).toBe("single_elim");
    expect(grosse.categories[0]?.fallback).toMatchObject({ code: "pool-too-large" });
  });
});

describe("buildSizingPanel — les médailles", () => {
  const OPTS_BASE = {
    dayStartMs: JOUR,
    dayEndMs: JOUR + DEUX_HEURES,
  };

  it("chiffre les médailles à partir des seules inscriptions, sans competition_categories", () => {
    const panneau = buildSizingPanel(troisCategoriesDeHuit(), { ...SHARED, ...OPTS_BASE });
    expect(panneau.medals).toEqual({ gold: 3, silver: 3, bronze: 6, total: 12 });
    expect(panneau.categoryCount).toBe(3);
    expect(panneau.competitorCount).toBe(24);
    expect(panneau.fightCount).toBe(21);
  });

  it("donne l'or automatique au seul inscrit, et ne lui donne aucune minute de tapis", () => {
    const rows = [
      ...inscriptions(1, { ageGroup: "Adulte", weightClass: "Galo" }),
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" }),
    ];
    const panneau = buildSizingPanel(rows, { ...SHARED, ...OPTS_BASE });
    expect(panneau.singleCompetitorCount).toBe(1);
    expect(panneau.medals).toEqual({ gold: 2, silver: 1, bronze: 2, total: 5 });
    expect(toPlanningCategories(panneau.projection.categories)).toHaveLength(1);
  });

  it("compte le bronze d'une POULE, jamais deux : le format prime sur le mode de 3e place", () => {
    const enPoule: FormatByAgeGroup = { ...DEFAULT_FORMAT_BY_AGE_GROUP, Adulte: "pools" };
    const rows = inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" });
    const elimination = buildSizingPanel(rows, { ...SHARED, ...OPTS_BASE });
    const poule = buildSizingPanel(rows, { ...SHARED, ...OPTS_BASE, formatTable: enPoule });
    expect(elimination.medals.bronze).toBe(2);
    expect(poule.medals.bronze).toBe(1);
  });
});

describe("recommendTatamiCount", () => {
  const OPTS = { dayStartMs: JOUR, dayEndMs: JOUR + DEUX_HEURES };

  function categories() {
    return projectCategories(troisCategoriesDeHuit(), SHARED).categories;
  }

  it("rend le plus PETIT nombre de tapis qui tient dans la journée", () => {
    const reco = recommendTatamiCount(categories(), OPTS);
    expect(reco.recommended).toBe(2);
    expect(reco.candidates.map((c) => ({ t: c.tatamiCount, tient: c.fits }))).toEqual([
      { t: 1, tient: false },
      { t: 2, tient: true },
    ]);
    expect(reco.candidates[0]?.longestTatamiSeconds).toBe(8820);
    expect(reco.candidates[1]?.longestTatamiSeconds).toBe(5460);
    expect(reco.candidates[0]?.overrunSeconds).toBe(1620);
  });

  it("NE PEUT PAS diverger du planning réel : chaque candidat se rejoue à l'identique", () => {
    const cats = categories();
    const reco = recommendTatamiCount(cats, OPTS);
    const schedulables = toSchedulableCategories(cats);

    for (const candidat of reco.candidates) {
      const plans = planCategories(toPlanningCategories(cats), {
        tatamiCount: candidat.tatamiCount,
      });
      let finReelle = OPTS.dayStartMs;
      for (const plan of plans) {
        const ordonnees = plan.categoryIds.flatMap((id) => {
          const cat = schedulables.get(id);
          return cat ? [cat] : [];
        });
        const horaire = computeTatamiSchedule(ordonnees as SchedulableCategory[], OPTS.dayStartMs);
        finReelle = Math.max(finReelle, horaire.endsAt);
      }
      expect({
        tapis: candidat.tatamiCount,
        finAnnoncee: candidat.endsAtMs,
        finDuPlanningReel: finReelle,
      }).toEqual({
        tapis: candidat.tatamiCount,
        finAnnoncee: finReelle,
        finDuPlanningReel: finReelle,
      });
      expect(candidat.fits).toBe(finReelle <= OPTS.dayEndMs);
    }
  });

  it("recommande STRICTEMENT le minimum : le candidat d'en dessous déborde vraiment", () => {
    const cats = categories();
    const reco = recommendTatamiCount(cats, OPTS);
    const minimum = reco.recommended;
    expect(minimum).not.toBeNull();
    if (minimum === null || minimum < 2) return;
    const enDessous = planCategories(toPlanningCategories(cats), { tatamiCount: minimum - 1 });
    const pire = Math.max(...enDessous.map((t) => t.totalSeconds));
    expect({ tapis: minimum - 1, chargeMax: pire, tientDansLaJournee: pire <= 7200 }).toEqual({
      tapis: minimum - 1,
      chargeMax: pire,
      tientDansLaJournee: false,
    });
  });

  it("BOUGE quand un format bascule en poule, à effectif constant", () => {
    const enPoule: FormatByAgeGroup = { ...DEFAULT_FORMAT_BY_AGE_GROUP, Adulte: "pools" };
    const rows = [
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Pena" }),
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Leve" }),
      ...inscriptions(4, { ageGroup: "Adulte", weightClass: "Medio" }),
    ];
    const courte = { dayStartMs: JOUR, dayEndMs: JOUR + 70 * 60 * 1000 };
    const elimination = recommendTatamiCount(projectCategories(rows, SHARED).categories, courte);
    const poule = recommendTatamiCount(
      projectCategories(rows, { ...SHARED, formatTable: enPoule }).categories,
      courte,
    );
    expect({ elimination: elimination.recommended, poule: poule.recommended }).toEqual({
      elimination: 2,
      poule: 3,
    });
  });

  it("traite une heure de fin inconnue comme SANS BORNE, plutôt que d'en deviner une", () => {
    const reco = recommendTatamiCount(categories(), { dayStartMs: JOUR, dayEndMs: JOUR });
    expect(reco.recommended).toBe(1);
    expect(reco.candidates[0]?.overrunSeconds).toBe(0);
  });

  it("rend null plutôt qu'un nombre de tapis qu'on ne peut pas installer", () => {
    const reco = recommendTatamiCount(categories(), {
      dayStartMs: JOUR,
      dayEndMs: JOUR + 60 * 1000,
      maxTatamiCount: 3,
    });
    expect(reco.recommended).toBeNull();
    expect(reco.candidates).toHaveLength(3);
  });

  it("évalue AUSSI le nombre déclaré, par le même planning, pour qu'il se compare", () => {
    const reco = recommendTatamiCount(categories(), { ...OPTS, declaredTatamiCount: 6 });
    expect(reco.recommended).toBe(2);
    expect(reco.declared?.tatamiCount).toBe(6);
    expect(reco.declared).toEqual(evaluateTatamiCount(categories(), 6, OPTS));
  });

  it("rend le panneau complet, recommandation comprise", () => {
    const panneau = buildSizingPanel(troisCategoriesDeHuit(), { ...SHARED, ...OPTS });
    expect(panneau.totalFightSeconds).toBe(8820);
    expect(panneau.recommendation.recommended).toBe(2);
  });
});

describe("buildSizingPanel — une compétition sans personne", () => {
  it("ne recommande pas zéro tapis : un jour vide tient sur un tapis", () => {
    const panneau = buildSizingPanel([], {
      ...POOL3,
      dayStartMs: JOUR,
      dayEndMs: JOUR + DEUX_HEURES,
    });
    expect(panneau.categoryCount).toBe(0);
    expect(panneau.medals).toEqual({ gold: 0, silver: 0, bronze: 0, total: 0 });
    expect(panneau.recommendation.recommended).toBe(1);
  });
});
