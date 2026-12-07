import assert from "node:assert/strict";
import test from "node:test";
import { resolveWeaponSkin, type SkinInfo, type WeaponSkin } from "../src/lib/weaponSkins.ts";

const standard = { skinId: "standard", name: "Standard Vandal", icon: "standard.png" };
const gaia = { skinId: "gaia", name: "Gaia's Vengeance Vandal", icon: "gaia.png" };
const gaiaChroma = { ...gaia, name: "Gaia's Vengeance Vandal (Blue)", icon: "gaia-blue.png" };
const upgradeLevel = { current: 3, total: 4 };
const catalog = new Map<string, SkinInfo>([
  ["standard", standard],
  ["standard-level", standard],
  ["gaia", gaia],
  ["gaia-chroma", gaiaChroma],
  ["gaia-level", { ...gaia, upgradeLevel }],
]);
const loadout: WeaponSkin = {
  weapon_id: "vandal",
  skin_id: "standard",
  skin_level_id: "standard-level",
  chroma_id: "gaia-chroma",
  buddy_id: null,
};

test("uses Standard Vandal when Riot pairs it with a Gaia chroma", () => {
  assert.deepEqual(resolveWeaponSkin(loadout, catalog), { ...standard, upgradeLevel: undefined });
});

test("uses the chroma and upgrade level for the equipped skin", () => {
  const skin = { ...loadout, skin_id: "GAIA", skin_level_id: "gaia-level" };
  assert.deepEqual(resolveWeaponSkin(skin, catalog), { ...gaiaChroma, upgradeLevel });
});

test("ignores an upgrade that belongs to a different skin", () => {
  const skin = { ...loadout, skin_level_id: "gaia-level" };
  assert.deepEqual(resolveWeaponSkin(skin, catalog), { ...standard, upgradeLevel: undefined });
});

test("uses the skin level when a base skin ID is absent", () => {
  const skin = { ...loadout, skin_id: null };
  assert.deepEqual(resolveWeaponSkin(skin, catalog), { ...standard, upgradeLevel: undefined });
});
