/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node test harness loads TypeScript without a test framework. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const cache = new Map();
function load(relative) {
    const filename = path.join(root, relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const loaded = { exports: {} };
    cache.set(filename, loaded);
    let source = fs.readFileSync(filename, 'utf8');
    if (relative === 'hooks/useCalculator.ts') source += '\nexport { normalizeInputs, normalizePersistedData };';
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const localRequire = (name) => name.startsWith('@/') ? load(name.slice(2) + '.ts') : require(name);
    vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename })(localRequire, loaded, loaded.exports);
    return loaded.exports;
}
const { defaultValues, householdPreset } = load('constants/defaultValues.ts');
const { calculateAnalysisResult } = load('lib/analysis.ts');
const {
    applyHouseholdPresetToInputs, updateHouseholdCountInInputs, updateHouseholdSupplyArea, getHouseholdScenarios,
    buildHouseholdPlan, changeHouseholdSupply, getHouseholdRows, getHouseholdTargets, householdRowBalance, moveHouseholdAllocation,
    applyHouseholdRowEdits, preserveHouseholdSupplyAreas, sumHouseholdRows, snapshotHouseholds, suggestGeneralAllocation, updateHouseholdScenario,
} = load('lib/household-allocation.ts');
const { normalizeInputs, normalizePersistedData } = load('hooks/useCalculator.ts');
const inputs = structuredClone(defaultValues);
// Keep the historical household-only fixtures independent of commercial revenue.
inputs.commercialSale.enabled = false;
const scenarios = getHouseholdScenarios(inputs);
assert.equal(scenarios.activeId, 'baseline');
assert.equal(scenarios.plans.baseline.locked, true);
assert.equal(Object.keys(scenarios.plans).length, 3);
const allocationPlan = scenarios.plans.alternative1;
const rows = Object.fromEntries(getHouseholdRows(allocationPlan).map((row) => [row.id, row]));
const row59a = rows['unit-59a'];
const row59b = rows['unit-59b'];
const row59c = rows['unit-59c'];
const fixedCounts = sumHouseholdRows(Object.values(rows));
assert.deepEqual(fixedCounts, { supply: 262, first: 150, second: 94, rental: 18, general: 0 });
const targets = getHouseholdTargets(scenarios);
assert.deepEqual(targets, { supply: 262, first: 150, second: 94, rental: 18 });
const editedRows = applyHouseholdRowEdits(getHouseholdRows(allocationPlan), {
    'unit-59a': { supply: '87', first: '53' },
    'unit-59b': { supply: '19', first: '12' },
});
const editedPlan = buildHouseholdPlan(allocationPlan, targets, Object.fromEntries(editedRows.map((row) => [row.id, row])));
assert.ok(editedPlan);
assert.deepEqual(editedPlan.unitTypes.map((type) => type.supplyArea), allocationPlan.unitTypes.map((type) => type.supplyArea));
const alternativeArea = { ...allocationPlan, ...snapshotHouseholds(updateHouseholdSupplyArea(inputs, 'unit-59a', 26)) };
assert.equal(preserveHouseholdSupplyAreas(scenarios.plans.baseline, alternativeArea).unitTypes.find((type) => type.id === 'unit-59a').supplyArea, 26);
assert.equal(getHouseholdScenarios({ ...inputs, householdScenarios: {
    ...scenarios, plans: { ...scenarios.plans, baseline: { ...scenarios.plans.baseline, locked: false } },
} }).plans.baseline.locked, true);
const largerTargets = { ...targets, supply: 270 };
assert.equal(updateHouseholdScenario(inputs, { type: 'targets', targets: { ...targets, supply: 261 } }), inputs);
const changedTargets = updateHouseholdScenario(inputs, { type: 'targets', targets: largerTargets });
assert.equal(changedTargets.projectTarget, inputs.projectTarget);
assert.equal(changedTargets.unitAllocations, inputs.unitAllocations);
assert.deepEqual(changedTargets.householdScenarios.plans, scenarios.plans);
assert.equal(calculateAnalysisResult(changedTargets).totalRevenue, calculateAnalysisResult(inputs).totalRevenue);
const changedGroupTargets = updateHouseholdScenario(inputs, { type: 'targets', targets: { ...targets, first: 148, second: 96 } });
assert.equal(updateHouseholdScenario(changedGroupTargets, { type: 'apply', id: 'baseline' }), changedGroupTargets);
const supplied = changeHouseholdSupply(row59c, 2, true);
assert.equal(supplied.supply, 40);
assert.equal(supplied.general, 2);
assert.equal(householdRowBalance(supplied), 0);
assert.equal(changeHouseholdSupply(supplied, -2, true).general, 0);
assert.equal(changeHouseholdSupply(supplied, -3, true), null);
assert.equal(changeHouseholdSupply(row59c, 2, false).general, 0);
const transferred = moveHouseholdAllocation(row59b, row59c, 'second', 1);
assert.equal(transferred.from.second, 6);
assert.equal(transferred.to.second, 11);
assert.equal(householdRowBalance(transferred.from), 1);
assert.equal(householdRowBalance(transferred.to), -1);
assert.equal(moveHouseholdAllocation(row59b, row59c, 'second', 8), null);
const manual = { ...row59c, supply: 40, second: 11, rental: 13 };
const manualTotals = sumHouseholdRows(Object.values({ ...rows, 'unit-59c': manual }));
assert.deepEqual(suggestGeneralAllocation(row59c, manual, fixedCounts, manualTotals), supplied);
assert.equal(suggestGeneralAllocation(row59c, row59c, fixedCounts, manualTotals), null);
const reconciled = moveHouseholdAllocation(row59b, manual, 'second', 1, 1);
assert.equal(reconciled.from.second, 6);
assert.equal(reconciled.to.second, 11);
assert.equal(moveHouseholdAllocation(row59b, manual, 'second', 2, 1), null);
assert.equal(buildHouseholdPlan(allocationPlan, largerTargets, {}), null);
assert.equal(buildHouseholdPlan(allocationPlan, largerTargets, { 'unit-59a': { ...row59a, supply: 96 } }), null);
assert.equal(buildHouseholdPlan(allocationPlan, targets, { 'unit-59a': { ...row59a, first: 56, second: 32 } }), null);
assert.equal(buildHouseholdPlan(allocationPlan, targets, {
    'unit-59a': { ...row59a, first: 56 },
    'unit-59b': { ...row59b, first: 9 },
}), null);
assert.equal(buildHouseholdPlan(allocationPlan, { ...targets, supply: 261 }, {
    'unit-59a': { ...row59a, supply: 87, general: -1 },
}), null);
assert.equal(buildHouseholdPlan(scenarios.plans.baseline, targets, {}), null);
const expanded = buildHouseholdPlan(allocationPlan, largerTargets, {
    'unit-59a': { ...row59a, supply: 98, first: 56, general: 8 },
    'unit-59b': { ...row59b, supply: 17, first: 9, rental: 1 },
    'unit-59c': { ...row59c, supply: 37, rental: 11 },
});
assert.ok(expanded);
assert.deepEqual(sumHouseholdRows(getHouseholdRows(expanded)), { supply: 270, first: 150, second: 94, rental: 18, general: 8 });
assert.equal(expanded.unitAllocations.find((row) => row.unitTypeId === 'unit-59a' && row.tier === 'General').targetPricePerPyung, 0);
assert.equal(expanded.unitAllocations.find((row) => row.id === 'alloc-59a-2nd').count, 34);
assert.equal(updateHouseholdScenario(inputs, { type: 'save', id: 'alternative1', plan: expanded }), inputs);
const savedExpansion = updateHouseholdScenario(changedTargets, { type: 'save', id: 'alternative1', plan: expanded });
assert.equal(savedExpansion.projectTarget.totalHouseholds, 262);
assert.equal(savedExpansion.unitAllocations, inputs.unitAllocations);
assert.equal(updateHouseholdScenario(savedExpansion, { type: 'apply', id: 'alternative1' }), savedExpansion);
assert.equal(updateHouseholdScenario(savedExpansion, { type: 'lock', id: 'baseline', locked: false }), savedExpansion);
assert.equal(updateHouseholdScenario(savedExpansion, { type: 'save', id: 'baseline', plan: expanded }), savedExpansion);
const reviewedBaseline = updateHouseholdScenario(savedExpansion, {
    type: 'save', id: 'baseline', plan: { ...expanded, name: '기준안' }, baselineUnlocked: true,
});
assert.equal(reviewedBaseline.projectTarget.totalHouseholds, 262);
assert.equal(reviewedBaseline.householdScenarios.plans.baseline.locked, true);
assert.equal(updateHouseholdScenario(reviewedBaseline, { type: 'apply', id: 'alternative2' }), reviewedBaseline);
const appliedExpansion = updateHouseholdScenario(reviewedBaseline, { type: 'apply', id: 'alternative1' });
assert.equal(appliedExpansion.projectTarget.totalHouseholds, 270);
const reopenedExpansion = normalizeInputs(JSON.parse(JSON.stringify(appliedExpansion)));
assert.deepEqual(sumHouseholdRows(getHouseholdRows(reopenedExpansion.householdScenarios.plans.alternative1)),
    { supply: 270, first: 150, second: 94, rental: 18, general: 8 });
const customized = updateHouseholdSupplyArea(inputs, 'unit-49a', 21);
const draft = { ...scenarios.plans.alternative1, ...snapshotHouseholds(customized), name: '공급면적 조정안' };
assert.equal(updateHouseholdScenario(inputs, { type: 'save', id: 'baseline', plan: draft }), inputs);
const savedScenario = updateHouseholdScenario(inputs, { type: 'save', id: 'alternative1', plan: draft });
assert.equal(savedScenario.unitAllocations, inputs.unitAllocations);
assert.equal(savedScenario.projectTarget.totalHouseholds, 262);
const lockedScenario = updateHouseholdScenario(savedScenario, { type: 'lock', id: 'alternative1', locked: true });
assert.equal(updateHouseholdScenario(lockedScenario, { type: 'save', id: 'alternative1', plan: scenarios.plans.alternative2 }), lockedScenario);
const withEditedPrice = {
    ...lockedScenario,
    unitAllocations: lockedScenario.unitAllocations.map((item) =>
        item.unitTypeId === 'unit-49a' && item.tier === '1st' ? { ...item, targetPricePerPyung: 48000000 } : item),
};
const appliedScenario = updateHouseholdScenario(withEditedPrice, { type: 'apply', id: 'alternative1' });
assert.equal(appliedScenario.householdScenarios.activeId, 'alternative1');
assert.equal(appliedScenario.projectTarget.totalHouseholds, 262);
assert.equal(appliedScenario.unitAllocations.find((item) => item.unitTypeId === 'unit-49a' && item.tier === '1st').targetPricePerPyung, 48000000);
const reopenedScenario = normalizeInputs(JSON.parse(JSON.stringify(appliedScenario)));
assert.equal(reopenedScenario.unitTypes.find((type) => type.id === 'unit-49a').supplyArea, 21);
assert.equal(reopenedScenario.householdScenarios.plans.alternative1.locked, true);
const presetSaved = updateHouseholdScenario(reopenedScenario, {
    type: 'save', id: 'alternative2',
    plan: { ...scenarios.plans.alternative2, ...snapshotHouseholds(applyHouseholdPresetToInputs(inputs)), usePresetPrices: true },
});
const presetApplied = updateHouseholdScenario(presetSaved, { type: 'apply', id: 'alternative2' });
assert.equal(presetApplied.projectTarget.totalHouseholds, 262);
assert.equal(presetApplied.unitAllocations.find((item) => item.unitTypeId === 'unit-49a' && item.tier === '1st').targetPricePerPyung, 33900000);
const result = calculateAnalysisResult(inputs);
assert.equal(inputs.projectTarget.totalHouseholds, 262);
assert.equal(inputs.unitAllocations.filter(a => a.tier === '1st').reduce((s,a) => s+a.count,0),150);
assert.equal(inputs.unitAllocations.filter(a => a.tier === '2nd').reduce((s,a) => s+a.count,0),94);
for (const row of householdPreset) {
    const apartment = inputs.unitTypes.find(t => t.id === `unit-${row.key}`);
    const rental = inputs.unitTypes.find(t => t.id === `rental-${row.key}`);
    assert.equal(apartment.totalUnits + rental.totalUnits, row.first + row.second + row.rental);
}
const rentalRevenue = inputs.unitAllocations.filter(a => a.unitTypeId.startsWith('rental-')).reduce((sum,a) => sum + a.count * inputs.unitTypes.find(t => t.id === a.unitTypeId).supplyArea * a.targetPricePerPyung,0);
assert.equal(rentalRevenue, 6552000000);
assert.equal(result.totalRevenue, 273138600000);
assert.deepEqual(JSON.parse(JSON.stringify(normalizeInputs(inputs).unitAllocations)), inputs.unitAllocations);
assert.equal(result.unitPricing.find(p => p.allocationId === 'alloc-49a-1st').totalPrice,610200000);
assert.equal(result.unitPricing.find(p => p.allocationId === 'alloc-49a-2nd').totalPrice,1017000000);
const temporaryAreaSaved = { ...inputs, unitTypes: inputs.unitTypes.map(t => t.id.endsWith('49a') ? { ...t, supplyArea: 21 } : t) };
assert.equal(normalizeInputs(temporaryAreaSaved).unitTypes.find(t => t.id === 'unit-49a').supplyArea,18);
const changed = updateHouseholdCountInInputs(inputs,'unit-59c','1st',17);
assert.equal(changed.projectTarget.totalHouseholds,263);
assert.equal(changed.unitAllocations.find(a=>a.id==='alloc-59c-2nd').count,10);
assert.equal(changed.unitAllocations.find(a=>a.id==='alloc-59c-rental').count,12);
assert.equal(inputs.unitAllocations.find(a=>a.id==='alloc-59c-1st').count,16);
assert.equal(updateHouseholdCountInInputs(inputs,'unit-49a','1st',-3).unitTypes.find(t=>t.id==='unit-49a').totalUnits,7);
const areaChanged = updateHouseholdSupplyArea(inputs,'unit-59c',26);
assert.equal(areaChanged.unitTypes.find(t=>t.id==='rental-59c').supplyArea,26);
assert.equal(calculateAnalysisResult(areaChanged).totalRevenue - result.totalRevenue,1204600000);
const legacy = { ...inputs, unitTypes:[{id:'u1',name:'59 Type',category:'APARTMENT',supplyArea:25,totalUnits:125},{id:'custom',name:'Other',category:'MISC',supplyArea:1}],unitAllocations:[{id:'a1',unitTypeId:'u1',tier:'1st',count:125,targetPricePerPyung:30000000},{id:'custom-income',unitTypeId:'custom',tier:'General',count:1,targetPricePerPyung:1000000}] };
const normalizedLegacy = normalizeInputs(legacy);
assert.equal(normalizedLegacy.unitTypes.some(t=>t.id==='unit-49a'),true);
assert.equal(normalizedLegacy.projectTarget.totalHouseholds,262);
const applied = applyHouseholdPresetToInputs(normalizedLegacy);
assert.equal(applied.unitTypes.some(t=>t.id==='u1'),false);
assert.equal(applied.unitAllocations.find(a=>a.id==='custom-income').targetPricePerPyung,1000000);
assert.equal(applied.advancedCategories,normalizedLegacy.advancedCategories);
assert.deepEqual(applyHouseholdPresetToInputs(applied),applied);
assert.deepEqual(JSON.parse(JSON.stringify(normalizeInputs(JSON.parse(JSON.stringify(applied))).unitAllocations)),applied.unitAllocations);
const oldSavedProject = {
    ...legacy,
    projectTarget: { ...legacy.projectTarget, totalHouseholds: 254 },
    unitTypes: [
        { id: 'u2', name: '84 Type', category: 'APARTMENT', supplyArea: 34, totalUnits: 64 },
        { id: 'u3', name: '73 Type', category: 'APARTMENT', supplyArea: 31, totalUnits: 47 },
        { id: 'u1', name: '59 Type', category: 'APARTMENT', supplyArea: 25, totalUnits: 125 },
        { id: 'u6', name: '임대 84Type', category: 'RENTAL', supplyArea: 34, totalUnits: 3 },
        { id: 'u5', name: '임대 73Type', category: 'RENTAL', supplyArea: 31, totalUnits: 3 },
        { id: 'u4', name: '임대 59Type', category: 'RENTAL', supplyArea: 25, totalUnits: 12 },
        legacy.unitTypes[1],
    ],
};
const upgraded = normalizeInputs(JSON.parse(JSON.stringify(oldSavedProject)));
assert.equal(upgraded.projectTarget.totalHouseholds,262);
assert.equal(upgraded.unitTypes.filter(t=>t.category==='APARTMENT').reduce((sum,t)=>sum+t.totalUnits,0),244);
assert.equal(upgraded.unitTypes.filter(t=>t.category==='RENTAL').reduce((sum,t)=>sum+t.totalUnits,0),18);
assert.equal(upgraded.unitAllocations.filter(a=>a.tier==='1st').reduce((sum,a)=>sum+a.count,0),150);
assert.equal(upgraded.unitAllocations.filter(a=>a.tier==='2nd').reduce((sum,a)=>sum+a.count,0),94);
assert.equal(upgraded.unitTypes.some(t=>t.id==='u3'),false);
assert.equal(calculateAnalysisResult(upgraded).totalRevenue,273139600000);
assert.deepEqual(JSON.parse(JSON.stringify(normalizeInputs(upgraded))),JSON.parse(JSON.stringify(upgraded)));
const editedThenReloaded = normalizeInputs(updateHouseholdCountInInputs(upgraded,'unit-49a','1st',14));
assert.equal(editedThenReloaded.projectTarget.totalHouseholds,263);
assert.equal(editedThenReloaded.unitAllocations.find(a=>a.id==='alloc-49a-1st').count,14);
const duplicated = { ...inputs, unitAllocations: [...inputs.unitAllocations, { ...inputs.unitAllocations[0], id: 'duplicate-49a', count: 2 }] };
const consolidated = updateHouseholdCountInInputs(duplicated, 'unit-49a', '1st', 15);
assert.equal(consolidated.unitAllocations.filter(a => a.unitTypeId === 'unit-49a' && a.tier === '1st').reduce((sum,a) => sum+a.count,0),15);
// Actual project deficit is recovered from original prices, including rental
// income, then allocated only to apartment members by supply area.
const uniform = structuredClone(inputs);
uniform.unitAllocations.filter(a=>a.tier==='1st').forEach(a=>a.targetPricePerPyung=30000000);
uniform.unitAllocations.filter(a=>a.tier==='2nd').forEach(a=>a.targetPricePerPyung=55000000);
const weighted = normalizePersistedData({version:12, inputs:uniform});
for (const row of calculateAnalysisResult(weighted).deficitAllocation.comparisons) {
    assert.equal(row.base, {18:610200000,25:802500000,34:1020000000}[row.area]);
    assert.equal(row.extra,0);
    assert.ok(row.difference>=400000000);
}
assert.equal(normalizePersistedData({version:13, inputs:uniform}).unitAllocations.find(a=>a.id==='alloc-49a-1st').targetPricePerPyung,30000000);
const oldWeighted = structuredClone(inputs);
for (const a of oldWeighted.unitAllocations) {
    if (a.unitTypeId === 'unit-49a') a.targetPricePerPyung = a.tier === '1st' ? 33000000 : 994000000 / 18;
    if (a.unitTypeId.startsWith('unit-59') && a.tier === '1st') a.targetPricePerPyung = 31500000;
}
const upgradedRates = normalizePersistedData({version:13, inputs:oldWeighted});
assert.deepEqual(upgradedRates.unitAllocations, normalizeInputs(inputs).unitAllocations);
assert.equal(normalizePersistedData({version:14, inputs:oldWeighted}).unitAllocations.find(a=>a.id==='alloc-49a-1st').targetPricePerPyung,33000000);
const weightedCost = structuredClone(weighted);
weightedCost.advancedCategories = [{id:'cost',title:'사업비',items:[{id:'cost',amount:result.totalRevenue+4163000000}]}];
const funded = calculateAnalysisResult(weightedCost);
assert.equal(funded.deficitAllocation.remainingDeficit,0);
assert.equal(funded.totalRevenue,weightedCost.advancedCategories[0].items[0].amount);
for (const row of funded.deficitAllocation.comparisons) {
    const expected = row.area === 18 ? 6800000 : row.area * (4163000000 - 13 * 6800000) / 3929;
    assert.ok(Math.abs(row.extra - expected) < 0.001);
    assert.ok(row.difference >= 400000000);
}
assert.ok(funded.unitPricing.filter(p=>p.tier!=='1st').every(p=>p.additionalContribution===0));
const { currentContributionPlan, applyContributionPlan } = load('lib/contribution-plan.ts');
const equalPlan = { ...currentContributionPlan(weightedCost), basis:'equal', gap:300000000 };
const equalInputs = applyContributionPlan(weightedCost, equalPlan, false);
assert.equal(equalInputs.unitAllocations, weightedCost.unitAllocations);
const equalResult = calculateAnalysisResult(equalInputs);
assert.ok(equalResult.deficitAllocation.comparisons.every(row=>Math.abs(row.extra-4163000000/150)<0.001));
const priceResult = calculateAnalysisResult(applyContributionPlan(equalInputs,{...equalPlan,basis:'price'},false));
assert.ok(priceResult.deficitAllocation.comparisons.every(row=>Math.abs(row.extra/row.base-4163000000/130055100000)<1e-9));
const alternative = { ...equalPlan, rate:31000000, premium18:10, premium25:6 };
const alternatives = { ...equalInputs, contributionAlternatives:{one:alternative} };
const restored = normalizePersistedData({version:14,inputs:JSON.parse(JSON.stringify(alternatives))});
assert.deepEqual(restored.contributionAlternatives.one,alternative);
assert.deepEqual(currentContributionPlan(restored),equalPlan);
const appliedRates = applyContributionPlan(restored, alternative, true);
const updated = appliedRates.unitAllocations;
assert.equal(updated.find(a=>a.id==='alloc-49a-1st').targetPricePerPyung,34100000);
assert.equal(updated.find(a=>a.id==='alloc-59a-1st').targetPricePerPyung,32860000);
assert.equal(updated.find(a=>a.id==='alloc-84a-1st').targetPricePerPyung,31000000);
assert.deepEqual(updated.filter(a=>a.tier==='General'),restored.unitAllocations.filter(a=>a.tier==='General'));
assert.equal(updated.find(a=>a.id==='alloc-49a-2nd').targetPricePerPyung,55000000);
assert.equal(updated.find(a=>a.id==='alloc-59a-2nd').targetPricePerPyung,53000000);
assert.equal(updated.find(a=>a.id==='alloc-84a-2nd').targetPricePerPyung,50000000);
// Version 14 used the minimum-gap price at 18 pyeong and flat pricing elsewhere.
const previous = structuredClone(uniform);
previous.unitAllocations.find(a=>a.id==='alloc-49a-2nd').targetPricePerPyung=1010200000/18;
previous.contributionRates={rate:30000000,premium18:13,premium25:7};
previous.contributionAlternatives={one:{...previous.contributionRates,scope:'first',basis:'area',gap:400000000,enabled:true}};
const migratedSecond = normalizePersistedData({version:14,inputs:previous});
assert.equal(migratedSecond.contributionAlternatives.one.sharePremiums,true);
assert.equal(migratedSecond.contributionAlternatives.one.secondRate,50000000);
const secondDefaults = calculateAnalysisResult(migratedSecond).deficitAllocation.secondComparisons;
assert.equal(secondDefaults.reduce((total,row)=>total+row.count,0),94);
for (const row of secondDefaults) {
    assert.equal(row.base,{18:1017000000,25:1337500000,34:1700000000}[row.area]);
}
const previousManual = structuredClone(previous);
previousManual.unitAllocations.find(a=>a.id==='alloc-59b-2nd').targetPricePerPyung=57300000;
const keptManual = normalizePersistedData({version:14,inputs:previousManual});
assert.equal(keptManual.unitAllocations.find(a=>a.id==='alloc-59b-2nd').targetPricePerPyung,57300000);
const flatSecond = applyContributionPlan(restored,{...equalPlan,sharePremiums:false},true);
assert.ok(flatSecond.unitAllocations.filter(a=>a.tier==='2nd').every(a=>a.targetPricePerPyung===50000000));
assert.deepEqual(flatSecond.unitAllocations.filter(a=>a.tier==='1st'),restored.unitAllocations.filter(a=>a.tier==='1st'));
const savedFlat = normalizePersistedData({version:15,inputs:JSON.parse(JSON.stringify(flatSecond))});
assert.equal(currentContributionPlan(savedFlat).sharePremiums,false);
const changedFirstOnly = applyContributionPlan(savedFlat,{...currentContributionPlan(savedFlat),premium18:15,premium25:9},true);
assert.ok(changedFirstOnly.unitAllocations.filter(a=>a.tier==='2nd').every(a=>a.targetPricePerPyung===50000000));
const customSecond = applyContributionPlan(changedFirstOnly,{...currentContributionPlan(changedFirstOnly),sharePremiums:true,secondRate:60000000},true);
assert.equal(customSecond.unitAllocations.find(a=>a.id==='alloc-49a-2nd').targetPricePerPyung,69000000);
assert.equal(customSecond.unitAllocations.find(a=>a.id==='alloc-59a-2nd').targetPricePerPyung,65400000);
assert.equal(customSecond.unitAllocations.find(a=>a.id==='alloc-84a-2nd').targetPricePerPyung,60000000);
assert.deepEqual(applyContributionPlan(customSecond,currentContributionPlan(customSecond),true),customSecond);
const oldPlan = { ...currentContributionPlan(inputs), secondRate:55000000 };
const v15 = applyContributionPlan(inputs, oldPlan, true);
v15.contributionAlternatives = {one:oldPlan};
const rebased = normalizePersistedData({version:15,inputs:v15});
assert.equal(currentContributionPlan(rebased).secondRate,50000000);
assert.equal(rebased.contributionAlternatives.one.secondRate,55000000);
assert.equal(calculateAnalysisResult(rebased).totalRevenue,result.totalRevenue);
const oldCustom = structuredClone(v15);
oldCustom.unitAllocations.find(a=>a.id==='alloc-59a-2nd').targetPricePerPyung=57000000;
assert.equal(normalizePersistedData({version:15,inputs:oldCustom}).unitAllocations.find(a=>a.id==='alloc-59a-2nd').targetPricePerPyung,57000000);
assert.equal(currentContributionPlan(normalizePersistedData({version:16,inputs:v15})).secondRate,55000000);
assert.equal(currentContributionPlan(normalizePersistedData({version:15,inputs:customSecond})).secondRate,60000000);
const historical = structuredClone(uniform);
historical.unitAllocations.filter(a=>a.tier==='1st').forEach(a=>a.targetPricePerPyung=45000000);
const migrated = normalizePersistedData({version:11,inputs:historical});
assert.equal(migrated.unitAllocations.find(a=>a.id==='alloc-84a-1st').targetPricePerPyung,30000000);
assert.equal(normalizePersistedData({version:12,inputs:historical}).unitAllocations.find(a=>a.id==='alloc-84a-1st').targetPricePerPyung,45000000);
assert.equal(result.estimatedPrices.type84,1020000000);
assert.equal(calculateAnalysisResult(updateHouseholdSupplyArea(inputs,'unit-84a',32)).estimatedPrices.type84,960000000);
const deficitInputs = {
    ...historical,
    advancedCategories: [{ id: 'test-cost', title: '사업비', items: [{ id: 'cost', name: '사업비', amount: 358422000000, calculationBasis: 'fixed' }] }],
    allocateDeficitToMembers: true,
    deficitScope: "all",
};
const firstOnly = { ...deficitInputs, deficitScope: undefined };
const blocked = calculateAnalysisResult(firstOnly);
assert.equal(blocked.deficitAllocation.memberArea,4163);
assert.equal(blocked.deficitAllocation.memberCount,150);
assert.equal(blocked.deficitAllocation.remainingDeficit,20160000000);
assert.equal(blocked.totalRevenue,338262000000);
const reference = structuredClone(firstOnly);
reference.unitAllocations.filter(a=>a.tier==='1st').forEach(a=>a.targetPricePerPyung=1e9/34);
const base = calculateAnalysisResult({...reference, allocateDeficitToMembers:false}).totalRevenue;
reference.advancedCategories[0].items[0].amount = base + 4163000000;
const balanced = calculateAnalysisResult(reference);
assert.equal(balanced.deficitAllocation.remainingDeficit,0);
assert.ok(balanced.unitPricing.filter(p=>p.tier!=='1st').every(p=>p.additionalContribution===0));
assert.equal(Math.round(balanced.estimatedPrices.type84),1034000000);
assert.ok(balanced.deficitAllocation.comparisons.every(r=>r.difference>=400000000));
reference.advancedCategories[0].items[0].amount = base + 20160000000;
const limited = calculateAnalysisResult(reference);
assert.equal(limited.deficitAllocation.remainingDeficit,0);
assert.equal(limited.deficitAllocation.comparisons[0].difference,400000000);
assert.ok(limited.deficitAllocation.comparisons.every(r=>r.difference>=400000000));
assert.ok(Math.abs(limited.unitPricing.reduce((sum,p)=>sum+p.revenueContribution,0)-limited.totalRevenue)<0.001);
reference.advancedCategories[0].items[0].amount = 358422000000;
const capped = calculateAnalysisResult(reference);
assert.ok(capped.deficitAllocation.remainingDeficit > 0);
assert.ok(capped.deficitAllocation.comparisons.every(r=>Math.round(r.difference)===400000000));
assert.equal(Math.round(capped.estimatedPrices.type84),1470000000);
assert.equal(Math.round(capped.totalRevenue + capped.deficitAllocation.remainingDeficit),358422000000);
// Leave exactly 84.61억원 after the first tier reaches the gap limit.
const stagedInputs = structuredClone(reference);
const residual = 8461000000;
stagedInputs.advancedCategories[0].items[0].amount = capped.totalRevenue + residual;
for (const scope of ['firstThenSecond', 'firstThenAll']) {
    for (const residualBasis of ['equal', 'area', 'price']) {
        const plan = { ...currentContributionPlan(stagedInputs), scope, residualBasis };
        const applied = applyContributionPlan(stagedInputs, plan, false);
        assert.deepEqual(currentContributionPlan(normalizePersistedData({version:16, inputs:applied})),plan);
        const staged = calculateAnalysisResult(applied);
        const a = staged.deficitAllocation;
        assert.equal(Math.round(a.residualAllocated), residual);
        assert.equal(a.remainingDeficit, 0);
        assert.equal(staged.totalRevenue, staged.totalProjectCost);
        assert.ok(a.comparisons.every(r => Math.round(r.difference) >= plan.gap));
        const rows = [...a.comparisons, ...a.secondComparisons];
        const weight = row => residualBasis === 'equal' ? 1 : residualBasis === 'area' ? row.area : row.base;
        const targets = scope === 'firstThenSecond' ? a.secondComparisons : rows;
        const totalWeight = targets.reduce((sum,r)=>sum + weight(r)*r.count,0);
        for (const [i,row] of rows.entries()) {
            const initial = capped.deficitAllocation.comparisons[i]?.extra ?? 0;
            const extra = targets.includes(row) ? residual * weight(row) / totalWeight : 0;
            assert.ok(Math.abs(row.extra - initial - extra) < 0.001);
        }
        assert.equal(calculateAnalysisResult({...applied,allocateDeficitToMembers:false}).deficitAllocation.allocatedTotal,0);
    }
}
for (const basis of ['area', 'equal', 'price']) {
    const plan = {...currentContributionPlan(stagedInputs), scope:'second', basis};
    const applied = applyContributionPlan(stagedInputs, plan, false);
    assert.deepEqual(currentContributionPlan(normalizePersistedData({version:16, inputs:applied})), plan);
    const result = calculateAnalysisResult(applied);
    const a = result.deficitAllocation;
    assert.equal(a.memberCount, 94);
    assert.equal(a.memberArea, 2625);
    assert.equal(a.remainingDeficit, 0);
    assert.equal(a.residualAllocated, 0);
    assert.equal(result.totalRevenue, result.totalProjectCost);
    assert.ok(result.unitPricing.every(p=>p.tier==='2nd' || p.additionalContribution===0));
    assert.ok(a.comparisons.every(r=>r.final===r.base && r.difference>=plan.gap));
    const weight = r => basis==='area' ? r.area : basis==='equal' ? 1 : r.base;
    const totalWeight = a.secondComparisons.reduce((sum,r)=>sum+weight(r)*r.count,0);
    for (const r of a.secondComparisons) {
        assert.ok(Math.abs(r.extra - a.deficit*weight(r)/totalWeight)<0.001);
    }
    const empty = calculateAnalysisResult({...applied,unitAllocations:applied.unitAllocations.filter(a=>a.tier!=='2nd')}).deficitAllocation;
    assert.equal(empty.memberCount,0);
    assert.equal(empty.remainingDeficit,empty.deficit);
    assert.equal(calculateAnalysisResult({...applied,allocateDeficitToMembers:false}).deficitAllocation.allocatedTotal,0);
}
console.log('PASS: second tier only, full deficit, all three bases, no eligible units, persistence');
const noSecond = {...stagedInputs, deficitScope:'firstThenSecond',
    unitAllocations:stagedInputs.unitAllocations.filter(a=>a.tier!=='2nd' && a.tier!=='1st')};
assert.ok(calculateAnalysisResult(noSecond).deficitAllocation.remainingDeficit > 0);
console.log('PASS: staged allocation, 84.61억 remainder, all six combinations and persistence');
const originalInputsJson = JSON.stringify(deficitInputs);
const deficitResult = calculateAnalysisResult(deficitInputs);
assert.equal(deficitResult.deficitAllocation.deficit,20160000000);
assert.equal(deficitResult.deficitAllocation.memberArea,6788);
assert.equal(deficitResult.deficitAllocation.memberCount,244);
assert.equal(deficitResult.totalRevenue,358422000000);
assert.equal(deficitResult.deficitAllocation.remainingDeficit,0);
assert.equal(deficitResult.deficitAllocation.additionalPerPyung,20160000000/6788);
assert.equal(JSON.stringify(deficitInputs),originalInputsJson);
let additionalSum = 0;
let finalRevenueSum = 0;
for (const allocation of deficitInputs.unitAllocations) {
    const pricing = deficitResult.unitPricing.find(p=>p.allocationId===allocation.id);
    additionalSum += pricing.additionalContribution * allocation.count;
    finalRevenueSum += pricing.totalPrice * allocation.count;
    if (allocation.unitTypeId.startsWith('rental-')) {
        assert.equal(pricing.additionalContribution,0);
        assert.equal(pricing.pricePerPyung,13000000);
    } else {
        assert.equal(pricing.basePricePerPyung,allocation.tier==='1st'?45000000:55000000);
        const gapAdjustment = allocation.tier === '2nd' ? 400000000 - pricing.supplyArea * 10000000 : 0;
        assert.ok(Math.abs(pricing.additionalContribution - gapAdjustment - pricing.supplyArea*(20160000000-11350000000)/6788)<0.001);
    }
}
assert.ok(Math.abs(additionalSum-20160000000)<0.001);
assert.ok(Math.abs(finalRevenueSum-deficitResult.totalRevenue)<0.001);
assert.equal(deficitResult.estimatedPrices.type59,deficitResult.unitPricing.find(p=>p.allocationId==='alloc-59a-1st').totalPrice);
assert.deepEqual(calculateAnalysisResult(deficitInputs),deficitResult);
const allocationOff = { ...deficitInputs, allocateDeficitToMembers:false };
const offResult = calculateAnalysisResult(allocationOff);
assert.equal(offResult.totalRevenue,338262000000);
assert.equal(offResult.deficitAllocation.remainingDeficit,20160000000);
assert.ok(offResult.unitPricing.every(p=>p.additionalContribution===0));
const manualPriceInputs = {
    ...allocationOff,
    unitAllocations: allocationOff.unitAllocations.map(a => a.id === 'alloc-49a-1st'
        ? { ...a, targetPricePerPyung: 4000 }
        : a),
};
const manualResult = calculateAnalysisResult(manualPriceInputs);
const manual49 = manualResult.unitPricing.find(p => p.allocationId === 'alloc-49a-1st');
assert.equal(manual49.baseTotalPrice, 72000);
assert.equal(manual49.totalPrice, 72000);
assert.equal(manual49.revenueContribution, 936000);
assert.equal(manualResult.totalRevenue, offResult.totalRevenue - 810000000 * 13 + 936000);
const automaticResult = calculateAnalysisResult({ ...manualPriceInputs, allocateDeficitToMembers: true });
const automatic49 = automaticResult.unitPricing.find(p => p.allocationId === 'alloc-49a-1st');
assert.equal(automatic49.baseTotalPrice, manual49.totalPrice);
assert.ok(automatic49.totalPrice > manual49.totalPrice);
const reloadedOff = normalizeInputs(JSON.parse(JSON.stringify(allocationOff)));
assert.equal(reloadedOff.allocateDeficitToMembers,false);
assert.equal(calculateAnalysisResult(reloadedOff).totalRevenue,338262000000);
const reloadedOn = normalizeInputs(JSON.parse(JSON.stringify(deficitInputs)));
assert.equal(calculateAnalysisResult(reloadedOn).totalRevenue,calculateAnalysisResult(reloadedOn).totalProjectCost);
const higherCost = structuredClone(deficitInputs);
higherCost.advancedCategories[0].items[0].amount+=1000000000;
assert.equal(calculateAnalysisResult(higherCost).deficitAllocation.deficit,21160000000);
assert.equal(calculateAnalysisResult(higherCost).totalRevenue,359422000000);
const moreMembers = updateHouseholdCountInInputs(deficitInputs,'unit-49a','1st',14);
assert.equal(calculateAnalysisResult(moreMembers).deficitAllocation.memberArea,6806);
assert.equal(calculateAnalysisResult(moreMembers).totalRevenue,358422000000);
const differentArea = updateHouseholdSupplyArea(deficitInputs,'unit-49a',19);
assert.equal(calculateAnalysisResult(differentArea).deficitAllocation.memberArea,6808);
assert.equal(calculateAnalysisResult(differentArea).totalRevenue,358422000000);
const zeroMemberArea = { ...deficitInputs, unitTypes: deficitInputs.unitTypes.map(t=>t.category==='APARTMENT'?{...t,supplyArea:0}:t) };
const unallocated = calculateAnalysisResult(zeroMemberArea);
assert.equal(unallocated.deficitAllocation.allocatedTotal,0);
assert.ok(unallocated.deficitAllocation.remainingDeficit>0);
assert.ok(unallocated.unitPricing.every(p=>Number.isFinite(p.totalPrice)));
const { calculateCommercialSale, commercialDefaults, commercialId } = load('lib/commercial-sale.ts');
const commercial = { ...commercialDefaults, enabled:true, deductFees:true };
const sale = calculateCommercialSale(commercial);
assert.equal(sale.gross,3500396900);
assert.equal(sale.vat,159108950);
assert.equal(sale.fee,105011907);
assert.equal(sale.net,3236276043);
assert.equal(calculateAnalysisResult(defaultValues).deficitAllocation.baseRevenue,result.deficitAllocation.baseRevenue + sale.net);
const previousWithoutCommercial = structuredClone(inputs);
delete previousWithoutCommercial.commercialSale;
assert.equal(normalizePersistedData({version:16,inputs:previousWithoutCommercial}).commercialSale.enabled,true);
assert.equal(normalizePersistedData({version:16,inputs}).commercialSale.enabled,false);
assert.equal(calculateCommercialSale({...commercial,buildingPercent:0}).vat,0);
assert.equal(calculateCommercialSale({...commercial,vatPercent:0}).vat,0);
assert.equal(calculateCommercialSale({...commercial,areaM2:-1}).applied,0);
assert.equal(calculateCommercialSale({...commercial,feePercent:101}).applied,0);
const saleInputs = { ...weightedCost, commercialSale:commercial };
const saleResult = calculateAnalysisResult(saleInputs);
assert.equal(saleResult.deficitAllocation.baseRevenue,funded.deficitAllocation.baseRevenue + sale.net);
assert.equal(saleResult.deficitAllocation.deficit, funded.deficitAllocation.deficit - sale.net);
assert.equal(saleResult.totalProjectCost,funded.totalProjectCost);
assert.equal(saleResult.unitPricing.filter(p=>p.allocationId===commercialId).length,1);
assert.ok(Math.abs(saleResult.unitPricing.reduce((sum,p)=>sum+p.revenueContribution,0)-saleResult.totalRevenue)<0.001);
const expenseFee = structuredClone(saleInputs);
expenseFee.commercialSale.deductFees=false;
expenseFee.advancedCategories[0].items.push({id:'sales-fee',name:'상가 분양경비',amount:sale.fee});
const expenseResult = calculateAnalysisResult(expenseFee);
assert.equal(expenseResult.deficitAllocation.baseRevenue,funded.deficitAllocation.baseRevenue+3341287950);
assert.equal(expenseResult.deficitAllocation.deficit,saleResult.deficitAllocation.deficit);
assert.deepEqual(expenseResult.deficitAllocation.comparisons,saleResult.deficitAllocation.comparisons);
assert.deepEqual(calculateAnalysisResult({...saleInputs,commercialSale:{...commercial,enabled:false}}),funded);
const savedSale = normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(saleInputs))});
assert.deepEqual(savedSale.commercialSale,commercial);
assert.deepEqual(calculateAnalysisResult(saleInputs),saleResult);
console.log('PASS: commercial sale, fee exclusion, deficit reduction, persistence and no double counting');
const surplus = calculateAnalysisResult(inputs);
assert.equal(surplus.deficitAllocation.allocatedTotal,0);
console.log('PASS: household migration, prices, 20.16-billion-won deficit allocation, toggles, persistence, rental exclusion, cost/count/area recalculation, and no double charging');

// VAT is derived from the entered supply amount, never written into it.
{
    const { calculateCostItemBreakdown } = load('lib/analysis.ts');
    const item = { id:'vat', name:'VAT', amount:1000000, calculationBasis:'fixed' };
    const cost = overrides => calculateCostItemBreakdown({...item, ...overrides}, inputs);
    assert.equal(cost({}).total,1000000);
    assert.equal(cost({includeVat:true}).total,1100000);
    assert.equal(cost({includeVat:false}).total,1000000);
    assert.equal(cost({includeVat:true,applicationRate:70}).total,770000);
    assert.equal(cost({includeVat:true,calculationBasis:'manual_pyeong',manualArea:5}).total,5500000);
    const subItems = [{id:'a',name:'A',amount:600000,includeVat:true},{id:'b',name:'B',amount:400000,includeVat:false}];
    assert.deepEqual(cost({includeVat:true,subItems}),{supply:1000000,vat:60000,total:1060000});
    assert.equal(cost({subItems,applicationRate:50}).total,530000);
    const fixture = {...inputs,advancedCategories:[{id:'vat',title:'VAT',items:[{...item,subItems},{...item,id:'base',amount:400000000000}]}]};
    const restored = normalizePersistedData({version:16,inputs:fixture});
    const result = calculateAnalysisResult(restored);
    assert.equal(restored.advancedCategories.find(c=>c.id==="vat").items[0].amount,1000000);
    const before = calculateAnalysisResult({...restored, advancedCategories:restored.advancedCategories.map(c=>c.id==="vat" ? {...c, items:[item,c.items[1]]} : c)});
    assert.equal(result.totalProjectCost-before.totalProjectCost,60000);
    assert.equal(result.deficitAllocation.deficit-before.deficitAllocation.deficit,60000);
    console.log('PASS: VAT, rates, mixed subitems, persistence and deficit');
}

{
    const { moveExpense, expenseRows } = load('lib/expense-move.ts');
    const restore = data => normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(data))});
    const initial = restore(defaultValues);
    const find = (data, id) => data.advancedCategories.flatMap(c=>c.items).filter(i=>i.id===id);
    const [source] = find(initial,'g2');
    Object.assign(source,{note:'연간 운영비', operatingCost:{years:6,annualWon:23000000}, calculationBasis:'fixed',amount:138000000,includeVat:true});
    const total = data => calculateAnalysisResult(data).totalProjectCost;
    const before = total(initial);
    const nested = restore(moveExpense(initial,{from:'general',itemId:'g2',to:'construction',parentId:'c4'}));
    assert.deepEqual(find(nested,'g2'),[{...source,parentId:'c4'}]);
    assert.equal(total(nested),before);
    const rows = expenseRows(nested.advancedCategories.find(c=>c.id==='construction').items);
    assert.deepEqual(rows.find(r=>r.item.id==='c4').group.map(i=>i.id),['c4','g2']);
    assert.equal(moveExpense(nested,{from:'construction',itemId:'c4',to:'construction',parentId:'g2'}),nested);
    const groupMove = {from:'construction',itemId:'c4',to:'general'};
    const locked = structuredClone(nested);
    find(locked,'g2')[0].isLocked=true;
    assert.equal(moveExpense(locked,groupMove),locked);
    const grouped = restore(moveExpense(nested,groupMove));
    assert.equal(find(grouped,'g2').length,1);
    assert.equal(find(grouped,'c4').length,1);
    const independent = restore(moveExpense(grouped,{from:'general',itemId:'g2',to:'general'}));
    assert.deepEqual(find(independent,'g2'),[source]);
    const returned = restore(moveExpense(independent,{from:'general',itemId:'c4',to:'construction'}));
    assert.equal(total(returned),before);
    assert.equal(find(returned,'c4').length,1);
    console.log('PASS: category move, nesting, cycle and lock protection, restoration, unchanged total');
}

{
    const fixedSecondTotal = 8461000000;
    const plan = {...currentContributionPlan(weightedCost), scope:'fixedSecond', fixedSecondTotal, basis:'area', residualBasis:'equal'};
    const saved = applyContributionPlan(weightedCost, plan, false);
    const restored = normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(saved))});
    assert.deepEqual(currentContributionPlan(restored),plan);
    function run(deficit, data=restored) {
        const base = calculateAnalysisResult({...data,allocateDeficitToMembers:false}).totalRevenue;
        const result = calculateAnalysisResult({...data,advancedCategories:[{id:'cost',title:'cost',items:[{id:'expense',amount:base+deficit}]}]});
        const a = result.deficitAllocation;
        const sum = rows=>rows.reduce((acc,r)=>acc+r.count*r.extra,0);
        assert.equal(Math.round(sum(a.secondComparisons)), Math.min(deficit,fixedSecondTotal));
        assert.equal(Math.round(sum(a.comparisons)+sum(a.secondComparisons)+a.remainingDeficit),deficit);
        assert.ok(a.comparisons.every(r=>Math.round(r.difference)>=plan.gap));
        return {price:Math.round(a.comparisons.find(r=>r.is84).final), remaining:Math.round(a.remainingDeficit)};
    }
    assert.deepEqual(run(35164400000),{price:1300000000,remaining:0});
    assert.deepEqual(run(31020400000),{price:1226000000,remaining:0});
    assert.deepEqual(run(36164400000),{price:1300000000,remaining:1000000000});
    assert.deepEqual(run(5000000000),{price:1020000000,remaining:0});
    assert.deepEqual(run(0),{price:1020000000,remaining:0});
    const high = structuredClone(restored);
    for (const allocation of high.unitAllocations.filter(a=>a.tier==='2nd')) allocation.targetPricePerPyung=65000000;
    assert.equal(run(90000000000,high).price,1300000000);
    console.log('PASS: fixed second-tier total, falling deficit, 34-pyeong ceiling, shortfall and persistence');
}

{
    const initial = structuredClone(weightedCost);
    const base = calculateAnalysisResult({...initial,allocateDeficitToMembers:false}).totalRevenue;
    initial.advancedCategories[0].items[0].amount = base + 35164400000;
    for (const scope of ['fixedSecond','firstThenSecond','first']) {
        const plan = {...currentContributionPlan(initial),scope,fixedSecondTotal:8461000000,residualBasis:'area'};
        const auto = calculateAnalysisResult(applyContributionPlan(initial,plan,false)).deficitAllocation;
        const ids = auto.comparisons.filter(r=>r.is84).flatMap(r=>r.allocationIds);
        assert.ok(ids.length);
        const manualFirst = Object.fromEntries(ids.map(id=>[id,250000000]));
        const applied = applyContributionPlan(initial,{...plan,manualFirst},false);
        const result = calculateAnalysisResult(applied);
        const a = result.deficitAllocation;
        assert.equal(Math.round(a.secondAdjustment),1680000000);
        assert.equal(Math.round(a.remainingDeficit), Math.round(auto.remainingDeficit));
        assert.ok(a.comparisons.filter(r=>r.is84).every(r=>r.final===1270000000 && r.extra===250000000));
        assert.deepEqual(a.comparisons.filter(r=>!r.is84).map(r=>r.extra),auto.comparisons.filter(r=>!r.is84).map(r=>r.extra));
        assert.ok(a.comparisons.every(r=>Math.round(r.difference)>=plan.gap));
        assert.equal(Math.round(result.unitPricing.reduce((sum,p)=>sum+p.revenueContribution,0)),Math.round(result.totalRevenue));
        assert.deepEqual(currentContributionPlan(normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(applied))})).manualFirst, manualFirst);
        assert.deepEqual(calculateAnalysisResult(applyContributionPlan(applied,plan,false)).deficitAllocation,auto);
        const linkedPlan = {...plan, manualFirst, linkFirstTo34:true};
        const linkedInputs = applyContributionPlan(initial,linkedPlan,false);
        const linkedResult = calculateAnalysisResult(linkedInputs);
        const linked = linkedResult.deficitAllocation;
        assert.ok(Math.abs(linked.linkedReduction-3/28)<1e-10);
        const expected = {18:6071429,25:120535714,34:250000000};
        for (const r of linked.comparisons) {
            assert.equal(r.extra,expected[r.area]);
            assert.equal(r.linkedTo34,r.area!==34);
            assert.ok(r.difference>=plan.gap-0.01);
        }
        assert.equal(Math.round(linked.secondAdjustment),1680000000+13*(6800000-expected[18])+81*(135000000-expected[25]));
        assert.equal(Math.round(linkedResult.totalRevenue),Math.round(result.totalRevenue));
        assert.equal(Math.round(linkedResult.unitPricing.reduce((sum,p)=>sum+p.revenueContribution,0)),Math.round(result.totalRevenue));
        assert.equal(currentContributionPlan(normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(linkedInputs))})).linkFirstTo34,true);
        assert.deepEqual(calculateAnalysisResult({...linkedInputs,linkFirstTo34:false}).deficitAllocation,a);
        assert.deepEqual(calculateAnalysisResult({...linkedInputs,manualFirst:undefined}).deficitAllocation,auto);
        const zero = calculateAnalysisResult({...linkedInputs,manualFirst:Object.fromEntries(ids.map(id=>[id,0]))});
        assert.ok(zero.deficitAllocation.comparisons.every(r=>r.extra===0));
        const repriced = applyContributionPlan(initial,{...linkedPlan,premium18:14,premium25:8},true);
        const changed = calculateAnalysisResult(repriced).deficitAllocation;
        const reference34 = calculateAnalysisResult({...repriced,manualFirst:undefined}).deficitAllocation.comparisons.find(r=>r.is84).extra;
        const ratio = Math.min(1,250000000 / reference34);
        assert.ok(changed.comparisons.filter(r=>r.area===18).every(r=>r.extra===Math.round(10400000*ratio)));
        assert.ok(changed.comparisons.filter(r=>r.area===25).every(r=>r.extra===Math.round(140000000*ratio)));
        const override = value=>calculateAnalysisResult({...applied, manualFirst:Object.fromEntries(ids.map(id=>[id,value]))}).deficitAllocation;
        assert.ok(override(0).comparisons.filter(r=>r.is84).every(r=>r.extra===0));
        assert.ok(override(350000000).comparisons.filter(r=>r.is84).every(r=>r.final===1300000000));
    }
    console.log('PASS: 34-pyeong manual 25000, individual and linked reductions, weights, cap, reset, zero and persistence');
}

{
    const plan = {...currentContributionPlan(weightedCost),scope:'weightedFinal',weightedExtra34:250000000,
        enforceWeightedGap:false,manualFirst:{'alloc-84a-1st':0},linkFirstTo34:true};
    const inputs = applyContributionPlan(weightedCost,plan,false);
    assert.deepEqual(currentContributionPlan(normalizePersistedData({version:16,inputs:JSON.parse(JSON.stringify(inputs))})),plan);
    const run = (deficit, overrides={}) => {
        const data = {...inputs,...overrides};
        const base = calculateAnalysisResult({...data,allocateDeficitToMembers:false}).totalRevenue;
        const result = calculateAnalysisResult({...data,advancedCategories:[{id:'cost',title:'cost',items:[{id:'ex',amount:base+deficit}]}]});
        const a=result.deficitAllocation;
        const sum=rows=>rows.reduce((n,r)=>n+r.extra*r.count,0);
        assert.equal(Math.round(sum(a.comparisons)+sum(a.secondComparisons)+a.remainingDeficit),deficit);
        assert.equal(Math.round(result.totalRevenue+a.remainingDeficit),result.totalProjectCost);
        assert.equal(Math.round(result.unitPricing.reduce((n,p)=>n+p.revenueContribution,0)),Math.round(result.totalRevenue));
        const anchor=a.comparisons.find(r=>r.is84).final;
        for (const r of a.comparisons) {
            const factor = r.area===18 ? 1.13 : r.area===25 ? 1.07 : 1;
            assert.equal(r.final, Math.round(anchor / 34 * r.area * factor));
            assert.ok(r.extra>=0 && r.requestedExtra===undefined);
        }
        assert.ok(anchor<=1300000000);
        return {a,anchor,first:sum(a.comparisons),second:sum(a.secondComparisons)};
    };
    const current=run(33502249247);
    assert.equal(current.anchor,1270000000);
    assert.equal(current.a.comparisons.find(r=>r.area===18).final,759758824);
    assert.equal(current.a.comparisons.find(r=>r.area===25).final,999191176);
    assert.ok(current.a.comparisons.some(r=>r.difference<400000000));
    const assertShared = ({a,second}) => {
        const ref=a.secondComparisons.find(r=>r.is84);
        for(const r of a.secondComparisons) {
            const w=r.area===18?1.13:r.area===25?1.07:1;
            assert.ok(Math.abs(r.extra/r.area-second/2730.63*w)<0.001);
            assert.ok(Math.abs(r.final/r.area/(ref.final/ref.area)-w)<1e-9);
        }
    };
    assertShared(current);
    const actual=run(33552249247,{weightedExtra34:230000000});
    assertShared(actual);
    assert.equal(actual.first,29326149976);
    assert.equal(Math.round(actual.second),4226099271);
    const unshared=applyContributionPlan(inputs,{...plan,sharePremiums:false},true);
    const off=run(33552249247,{unitAllocations:unshared.unitAllocations,contributionRates:unshared.contributionRates});
    assert.ok(off.a.secondComparisons.every(r=>Math.abs(r.extra/r.area-off.second/2625)<0.001));
    assert.equal(current.a.remainingDeficit,0);
    assert.equal(run(50000000000,{weightedExtra34:360000000}).anchor,1300000000);
    assert.equal(run(0).anchor,1020000000);
    assert.equal(run(50000000000,{weightedExtra34:0}).anchor,1020000000);
    assert.ok(run(10000000000).anchor<1270000000);
    const constrained=run(33502249247,{enforceWeightedGap:true});
    assert.ok(constrained.anchor<current.anchor && constrained.a.comparisons.every(r=>Math.round(r.difference)>=400000000));
    assert.equal(run(33502249247,{allocateDeficitToMembers:false}).a.remainingDeficit,33502249247);
    assert.ok(run(50000000000,{unitAllocations:inputs.unitAllocations.filter(x=>x.tier!=='2nd')}).a.remainingDeficit>0);
    console.log('PASS: weighted final prices, cap, optional gap, second-tier allocation, persistence',current.first,current.second);
}
