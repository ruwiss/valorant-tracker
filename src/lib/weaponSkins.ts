export interface WeaponSkin {
  weapon_id: string;
  skin_id: string | null;
  skin_level_id?: string | null;
  chroma_id: string | null;
  buddy_id: string | null;
}

export interface SkinInfo {
  skinId: string;
  name: string;
  icon: string;
  upgradeLevel?: { current: number; total: number };
}

export function resolveWeaponSkin(
  skin: WeaponSkin,
  catalog: ReadonlyMap<string, SkinInfo>,
): SkinInfo | undefined {
  const chroma = catalog.get(skin.chroma_id?.toLowerCase() ?? "");
  const level = catalog.get(skin.skin_level_id?.toLowerCase() ?? "");
  const equippedId = skin.skin_id || skin.skin_level_id || skin.chroma_id;
  const equipped = catalog.get(equippedId?.toLowerCase() ?? "");
  if (!equipped) return undefined;

  // Riot may send a chroma or level that belongs to another base skin.
  const visual = chroma?.skinId === equipped.skinId ? chroma : equipped;
  return {
    ...visual,
    upgradeLevel: level?.skinId === equipped.skinId ? level.upgradeLevel : undefined,
  };
}
