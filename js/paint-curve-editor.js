import { dryStonePath } from './dry-stone-path.js';
import { dryStoneNativeRestriction } from './dry-stone-native.js';
import { canFlipSwing, attachedWallFeatures, withWallFeatures, wallFeatureGroupIds, hasWallFeatures } from './dry-stone-features.js';
import { wallAccessory, checkWallFeatureModels, dryStoneGateChoices, dryStoneFeaturePlacement } from './wall-accessories.js';
import { paneWindowshade } from './editor-pane.js';
import { buildWallDraftModels } from './wall-draft-models.js';
import { wallDefaults } from './wall-defaults.js';
import { DRY_STONE_SHAPES, dryStoneAngledShape, DRY_STONE_CORNER_RADIUS, dryStoneShapeGuide, rectangleAxisScale } from './dry-stone-shapes.js';
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { barrierProgress, beforeBarrierWork } from './barrier-progress.js';
import { groupPose } from './persistent-groups.js';
import { legacyCedarTranslation } from './group-move.js';
import {
    MODULAR_BARRIERS, fitRegularStockPolygon, modularAngularTurn, modularArcStations, modularCornerShape, modularOpenTurns, modularRegularShape,
    planModularBarrier, snapBarrierLeg, snapModularEnd, TIED_CATWALK, WATTLE_CIRCLE_DIAMETER, WATTLE_EXPOSED_HEIGHT_MAX,
} from './modular-barrier.js';
import { WATTLE_SPLINE, WATTLE_SPLINE_SPAN } from './wattle-spline-fit.js';
import { CEDAR_BLUEPRINTS, CEDAR_GATE, CEDAR_POST_HEIGHT, CEDAR_RAIL_LENGTH, cedarOpenCourseIsCurved, cedarRailPitchIssue, cedarSavedStockLines, fitCedarOpenCurve, planCedarRailFence, legacyCedarStockOutline } from './cedar-rail-fence.js';

import { curveLayer, featureColors, stateOf } from './authoring-tools.js';
import { previewSplineCull, splineCullBlock } from './spline-cull-edit.js';
import {
    createDrawProfiles,
    DEFAULT_ROAD_MATERIAL,
    defaultDrawProfile,
    drawChoice,
    curveDrawKind,
    placeableDraw,
    drawGenerates,
    validDrawProfile,
    isTerrainKind,
    isWaterKind,
    TERRAIN_LAYER,
    PALISADE_LAYER,
    depthPointsFor,
    isAnalyticLakePreset,
    waterfallLayersWritable,
} from './draw-tools.js';
import { waterfallCommand, waterfallIdentity, waterfallDraftRecord, waterfallDraftRecords } from './draw-waterfall.js';
import { prepareWaterfall } from './shared-waterfalls.js';
import { canBreakDryStoneLoop, constrainRoundedBreakEnd, planDryStoneTStub, prepareDryStoneTJoin, previewDryStoneLoopBreak, resolveRoundedBreakProfile, dryStoneStubApproachSide, dryStoneStubNormal, dryStoneStubTip, MIN_T_STUB_LENGTH, pullDryStoneCutEnd, validateDryStoneStubDirection } from './dry-stone-loop-break.js';
import { WALL_CORNER_ANGLES, planDryStoneCorner } from './dry-stone-corner-placement.js';
import { planDryStoneStraightBay, snapDryStonePoint, snapDryStoneTranslation } from './dry-stone-placement-snap.js';
import { planDryStoneSplineJunction, splineJunctionSeat } from './dry-stone-spline-junction.js';
import { planWallJoinRepair, wallJoinPath, wallJoinReview } from './dry-stone-join-review.js';
import { planDryStoneTapers, setDryStoneTermination } from './dry-stone-tapers.js';
import { DRY_STONE, dryStoneSettings, dryStoneRequest, appendDryStonePreviewStub } from './dry-stone-profile.js';
import { samplePreviewTerrain } from './ground-overgrowth.js';
import { applyDryStoneWeather, dryStoneWeedCards } from './dry-stone-weather.js';
import { buildDryStoneMoss, softenMossBoundaries } from './dry-stone-moss.js';
import { dryStoneUV } from './dry-stone-uv.js';
import { terrainOf, lipPoints, march } from './falls.js';
import { SPACING } from './area.js';
import { lakeDepthPlan, validCoastProfile, waterDepthSection } from './terrain-paint.js';
import { prepareAuthoringGeneration } from './authoring-generation.js';
import { readLintelLength, readLintelPitch, readStoneAgePose, readStoneScale } from './stone-age-pose.js';
import { MENHIR_UPRIGHTS, MONOLITH_ASSETS, MONOLITH_UPRIGHTS, STONE_CIRCLE_TEMPLATES, monolithCirclePlan } from './monolith-circle.js';
import { api, json } from './api.js';
import { PalisadeAutoApply } from './palisade-autoapply.js';
import { leanTargetOptions } from './lean-capability.js';
import { leanRange, LEAN_VARIATION_MAX_DEG, TILT_MAX_DEG } from './palisade-lean.js';
import {
    preparePalisade, palisadeConstruction, palisadeReplacementBlock,
    palisadeAnchorDistance,
    gateMarkerPositions,
    fitStraightPalisadeEnd,
    fitPalisadeDraft, measuredWoodOutline,
    refitPalisadeGates,
    PALISADE_IMPERFECTION_INCHES,
    projectPalisadeStation,
    palisadeCourseLength,
    fitGateStation,
} from './palisade.js';
import { PALISADE_GATES, palisadeSettings, namedStakeVariants, stakeChoiceState, bermLimits } from './palisade-catalogue.js';
import { bindings, textFocus } from './keybindings.js';
import * as THREE from 'three';
import { paintRadius } from './tools.js';
import { $, el, say } from './dom.js';
import * as curveGeometry from './paint-curve.js';
import {
    handles,
    insertAnchor,
    extendOpenCurve,
    MAX_ANCHORS,
    MAX_FILL_ANCHORS,
    sampleCurve,
    filledOutline,
    filledSamples,
    roadSamples,
    generateShape,
    startingNodeCount,
    savedCurveShape,
    curvePoint,
} from './paint-curve.js';

export function paintCurveEditor(ctx, submit) {
    const button = $('btnPaintCurve'),
        list = $('paintCurveList'),
        tools = $('paintCurveTools');
    const group = new THREE.Group(),
        view = ctx.view;
    const canvas = view.renderer.domElement;
    const width = $('paintCurveWidth'),
        material = $('paintCurveMaterial');
    const progress = barrierProgress($('barrierApplyProgress'), $('barrierApplyMeter'), $('barrierApplyProgressText'));
    let autoProgress = null;
    let design = null, legacyCedarGuide = null, cedarReplacementNote = '';
    const legacyCedarMessage = 'Drag a post or rail to move the whole fence. Its original spline was not saved; reshaping needs a replacement guide.';
    const profiles = createDrawProfiles();
    const defaults = wallDefaults();
    const paneShade = paneWindowshade(tools, $('paintCurvePaneBody'), $('paintCurveShade'));
    let stubMirrored = false, stubHover = null, stubApproach = null;
    let armedWallFeature = '', shapeInWall = false, loopBreakDraft = false, roundedBreak = null, roundedBreakError = '', stubSplit = null, stubDraftMesh = null, wallIncludesStub = false;
    const wallBreakChoice = 'wall-t-junction';
    const taperChoice = 'wall-taper', postChoice='wall-end-post';
    const isCorner=choice=>Object.hasOwn(WALL_CORNER_ANGLES,choice);
    const isEndFitting=choice=>choice===taperChoice || choice===postChoice || isCorner(choice);
    const isWallFitting=choice=>choice===wallBreakChoice || isEndFitting(choice);
    const startWallBox = $('wallShapesBox'), editWallBox = $('wallShapeEditBox');
    const fittingTiles = $('wallFittingTiles');
    const wallSnapInputs=['wallSnapJoins','wallSnapGrid','wallSnapSpacing','wallSnapX','wallSnapY'].map(id=>$(id));
    const wallSnapKey='finux-landscaper-dry-stone-snap-v1';
    try {
        const prefs=JSON.parse(localStorage.getItem(wallSnapKey)??'null');
        if(Array.isArray(prefs))wallSnapInputs.forEach((el,i)=>{
            if(el.type==='checkbox'&&typeof prefs[i]==='boolean')el.checked=prefs[i];
            else if(el.type==='number'&&Number.isFinite(prefs[i]))el.value=String(prefs[i]);
        });
    } catch {}
    for(const el of wallSnapInputs)el.addEventListener('change',()=>{
        try{localStorage.setItem(wallSnapKey,JSON.stringify(wallSnapInputs.map(n=>n.type==='checkbox'?n.checked:n.valueAsNumber)));}catch{}
    });
    const straightBayButton=$('wallStraightBay'), straightBayLength=$('wallBayLength'),
        straightBayRotate=$('wallBayRotate'), straightBayCancel=$('wallBayCancel');
    const straightBayMime='application/x-finux-wall-bay';
    let straightBayArmed=false, straightBayDrag=false, straightBayFacing=0, straightBayHover=null;
    function wallSnapOptions(event, includeSelected=false){
        if(!dryStoneProfile()||event.altKey||(!wallSnapInputs[0].checked&&!wallSnapInputs[1].checked))return null;
        const a=sheet(), join=[];
        if(wallSnapInputs[0].checked)for(const r of a.paintCurves??[]){
            if(!includeSelected&&r.id===id||!r.profile?.dryStone||r.closed||r.anchors.length<2||!curveLayer(a,r)?.visible)continue;
            if(!r.junctionStubOf)join.push(r.anchors[0]);
            if(!r.junctionTargetOf)join.push(r.anchors.at(-1));
        }
        return {join,grid:wallSnapInputs[1].checked,spacing:wallSnapInputs[2].valueAsNumber,
            origin:{x:wallSnapInputs[3].valueAsNumber,y:wallSnapInputs[4].valueAsNumber},
            bounds:a,screen:p=>view.screenAt(p.x,p.y)};
    }
    // Shift constrains the fresh run to a straight continuation or a square
    // turn. Use this same result for both the ghost and the committed click.
    function freshWallPoint(e,p){
        const options=wallSnapOptions(e), snap=options?snapDryStonePoint(p,options):null;
        if(!e.shiftKey||!dryStoneProfile()||shapeKind!=='open-polyline'||!anchors.length)
            return {point:snap??p,snap,locked:false};
        const origin=anchors.at(-1),prev=anchors.at(-2);
        const t=prev?Math.atan2(origin.y-prev.y,origin.x-prev.x):0;
        const axes=[[Math.cos(t),Math.sin(t)],[-Math.sin(t),Math.cos(t)]];
        const near=snap?.kind==='join'?p:(snap??p);
        const dx=near.x-origin.x,dy=near.y-origin.y;
        const [u,v]=axes.sort(([ax,ay],[bx,by])=>Math.abs(dx*bx+dy*by)-Math.abs(dx*ax+dy*ay))[0];
        const project=p=>{
            const distance=(p.x-origin.x)*u+(p.y-origin.y)*v;
            return{x:origin.x+u*distance,y:origin.y+v*distance};
        };
        if(snap?.kind==='join'&&Math.hypot(project(snap).x-snap.x,project(snap).y-snap.y)<1e-7)
            return {point:snap,snap,locked:true};
        const point=project(near),a=sheet();
        if(point.x<0||point.y<0||point.x>a.sizeX||point.y>a.sizeY)return {point:null,snap:null,locked:true};
        return {point,snap:null,locked:true};
    }
    function reportWallSnap(hit){
        $('wallSnapStatus').textContent=hit ? (hit.kind==='join'?'Snapped to endpoint (not linked)':'Grid point')+
            ': '+Number(hit.x.toFixed(3))+' × '+Number(hit.y.toFixed(3))+' m.' :
            'Place points or drag a wall. Turn snapping off to place freely.';
    }
    function straightBayBlocked(){
        return !enabled||!editing()||!dryStoneProfile()||!drawMode()||
            !!pending||!!drag||inserting||extendFrom!==null||!!armedWallFeature||
            !!ctx.readOnly?.()||layerBlocked()||(ctx.connected&&!ctx.connected())||
            (anchors.length>0&&(!id||draftSignature()!==loadedDraft));
    }
    function refreshStraightBay(){
        straightBayButton.disabled=straightBayBlocked();
        straightBayButton.draggable=!straightBayButton.disabled;
        straightBayButton.classList.toggle('armed',straightBayArmed);
        straightBayButton.setAttribute('aria-pressed',String(straightBayArmed));
        straightBayRotate.hidden=straightBayCancel.hidden=!straightBayArmed;
    }
    function cancelStraightBay(){
        if(!straightBayArmed)return false;
        straightBayArmed=straightBayDrag=false;
        straightBayHover=null;
        clearGhost();
        reportWallSnap(null);
        refreshStraightBay();
        return true;
    }
    function armStraightBay(){
        if(straightBayBlocked())return false;
        straightBayArmed=true;
        canvas.focus({preventScroll:true});
        $('wallSnapStatus').textContent='Click to place or drag the bay here. Space rotates it.';
        refreshStraightBay();
        return true;
    }
    straightBayButton.onclick=()=>straightBayArmed?cancelStraightBay():armStraightBay();
    straightBayCancel.onclick=cancelStraightBay;
    straightBayRotate.onclick=()=>{
        straightBayFacing=(straightBayFacing+1)%4;
        canvas.focus({preventScroll:true});
        if(straightBayHover)previewStraightBay(...straightBayHover);
    };
    straightBayLength.oninput=()=>{if(straightBayHover)previewStraightBay(...straightBayHover);};
    function straightBayAt(e,p){
        return planDryStoneStraightBay(p,{length:straightBayLength.valueAsNumber,facing:straightBayFacing,
            bounds:sheet(),snap:wallSnapOptions(e,true)});
    }
    function previewStraightBay(e,p){
        straightBayHover=[e,p];
        clearGhost();
        const bay=straightBayAt(e,p);
        if(!bay)return;
        const geometry=new THREE.BufferGeometry().setFromPoints(bay.anchors.map(ground));
        ghost=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:bay.hit?.kind==='join'?0x58e9db:0xffbb56,depthWrite:false}));
        ghost.renderOrder=10;
        if(view.addWallEditGuides)view.addWallEditGuides(ghost);else view.scene.add(ghost);
        if(bay.hit)reportWallSnap(bay.hit);
        else $('wallSnapStatus').textContent='Click to place. Space rotates the bay 90°.';
    }
    function placeStraightBay(e,p){
        if(straightBayBlocked()){cancelStraightBay();return true;}
        const bay=straightBayAt(e,p);
        if(!bay){placementMessage('Choose a valid bay length and keep both tips on the map.','blocked');return true;}
        const next={...structuredClone(design),layerId:savedRecord(id)?.layerId??design.layerId,
            profile:{...structuredClone(design.profile),dryStone:structuredClone(id?defaults.get().profile:dryStoneProfile())}};
        clear();
        design=next;
        shapeKind='open-polyline';
        anchors=bay.anchors.map(p=>cornerPoint(p.x,p.y));
        selected=1;
        showProfile();
        redraw();
        reportWallSnap(bay.hit);
        placementMessage('Straight bay draft. Apply after the fit is ready.');
        return true;
    }
    let wallShapePhase = '';
    let draggedWallFitting = '';
    const showWallShapeBox = editingWall => {
        (editingWall ? startWallBox : editWallBox).open = false;
        (editingWall ? editWallBox : startWallBox).open = true;
    };
    startWallBox.addEventListener('toggle', () => { if (startWallBox.open) editWallBox.open = false; });
    editWallBox.addEventListener('toggle', () => { if (editWallBox.open) startWallBox.open = false; });
    const outlineIcons = {
        road: 'M3 18C9 18 12 6 21 6', 'open-polyline': 'M3 18L9 7H21',
        'open-rectangle': 'M5 20V4H19V20', rectangle: 'M3 6H21V18H3Z', square: 'M5 5H19V19H5Z',
        squircle: 'M12 3C20 3 21 4 21 12S20 21 12 21 3 20 3 12 4 3 12 3Z',
        circle: 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18Z', triangle: 'M12 3L21 20H3Z',
        pentagon: 'M12 3L21 9 18 21H6L3 9Z', hexagon: 'M7 4H17L22 12 17 20H7L2 12Z',
        octagon: 'M8 3H16L21 8V16L16 21H8L3 16V8Z', 'open-zigzag': 'M2 17L7 7 12 17 17 7 22 17',
        freeform: 'M5 4C10 2 21 5 21 11S16 14 14 18 4 23 3 16 0 7 5 4Z',
    };
    const wallOutlineButtons = DRY_STONE_SHAPES.map(([shape, label]) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const path = document.createElementNS(svg.namespaceURI, 'path');
        for (const [key, value] of Object.entries({viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':'2', 'aria-hidden':'true', class:'icon'}))
            svg.setAttribute(key, value);
        path.setAttribute('d', outlineIcons[shape]);
        svg.append(path);
        const button = el('button', {type:'button', className:'feature-button', title:label}, svg, el('span', {textContent:label}));
        button.dataset.wallOutline = shape;
        button.onclick = () => {
            if (button.disabled) return;
            cancelStraightBay();
            if (kind.value === shape) return;
            kind.value = shape;
            kind.onchange();
        };
        return [shape, button];
    });
    $('wallOutlineTiles').replaceChildren(...wallOutlineButtons.map(([, button]) => button));
    const terminalButtons = ['start','end'].map(end=>{
        const button=el('button',{type:'button',hidden:true,textContent:`Remove ${end} fitting`});
        button.onclick=()=>{
            if(button.disabled||!dryStoneProfile())return;
            cancelWallFeature();
            design.profile.dryStone=setDryStoneTermination(dryStoneProfile(),end,null);
            redraw();
        };
        $('wallTerminalActions').append(button);
        return {end,button};
    });
    function resetWallBoxes() {
        wallShapePhase = '';
        showWallShapeBox(false);
        $('wallConstructionBox').open = false;
        $('wallFeaturesBox').open = false;
    }
    const profilePanel = $('drawProfile');
    const fallSound = profilePanel && el('input', { id: 'drawWaterfallSound', type: 'checkbox', checked: true });
    const fallSoundField = profilePanel && el('label', { id: 'drawWaterfallSoundField', hidden: true }, fallSound, ' Waterfall sound');
    if (fallSoundField) profilePanel.append(fallSoundField);
    let fallContext = null;
    const profileFields = {
        width: $('drawWidth'),
        height: $('drawHeight'),
        density: $('drawDensity'),
        side: $('drawSide'),
        blocking: $('drawBlocking'),
    };
    const levelGround = $('drawLevelGround'),
        cliffGeometry = $('drawCliffGeometry'),
        cliffRough = $('drawCliffRough'),
        cliffFalloff = $('drawCliffFalloff');
    const reliefInputs = [levelGround, cliffGeometry, cliffRough, cliffFalloff].filter(Boolean);
    const paintPlacement = $('drawPaintPlacement'),
        drawMaterial = $('drawMaterial'),
        waterMode = $('drawWaterMode'),
        waterLevel = $('drawWaterLevel'),
        bankWidth = $('drawBankWidth'),
        depthPreset = $('drawDepthPreset'),
        capDepth = $('drawCapDepth'),
        seaSide = $('drawSeaSide');
    group.userData.splineGuides = true;
    let profileReach = null,
        previewCut = null;
    const palisadeDesign = () => design?.featureKind === 'palisade';
    const cedarDesign = () => palisadeDesign() && design.profile.cedarRail === true;
    const cedarFitCurve = () => design?.profile.cedarGateBay == null && cedarOpenCourseIsCurved(anchors);
    const cedarGate = $('cedarGate'), cedarGateBay = $('cedarGateBay');
    const modularProfile = () => design?.profile.modularBarrier;
    const canBendModular = () => modularCornerShape(modularProfile(), 'open-polyline');
    const modularBend = $('modularBendMode');
    const modularKit = () => MODULAR_BARRIERS[modularProfile()?.style];
    const dryStoneProfile = () => design?.profile.dryStone;
    const woodenDesign = () => !dryStoneProfile() && palisadeDesign() && !cedarDesign() && !modularProfile() && !monolithMode();
    const tiedConstruction = () => modularProfile()?.style === 'tied';
    const sharedConstruction = () => woodenDesign() || tiedConstruction();
    const palisadePanel = $('drawPalisade'), woodControls = $('palisadeWoodControls');
    const constructionHint = $('palisadeConstructionHint');
    const constructionButtons = ['wood', 'tied', 'stone', 'crib'].map(type => [type, $('palisadeMaterial-' + type)]);
    const constructionType = () => {
        if (woodenDesign()) return 'wood';
        if (design?.profile?.monolith?.barrier) return 'stone';
        if (['tied', 'crib'].includes(modularProfile()?.style)) return modularProfile().style;
        return null;
    };
    const constructionLocked = () => !!pending || !!drag || auto.hasWork || ctx.readOnly?.() || layerBlocked() ||
        (!!ctx.connected && !ctx.connected());
    let constructionPreferences = new Map(), manualBarrierApply = false, angularBefore = null, requestedAngularLead;
    const constructionPreview = () => id && constructionType() !== palisadeConstruction(savedRecord(id)?.profile);
    const finishConstruction = 'Apply or cancel the construction preview before changing the outline.';
    for (const [next, option] of constructionButtons) if (option) option.onclick = () => {
        const current = constructionType();
        if (!current || current === next || constructionLocked()) return;
        const profile = { ...design.profile };
        const old = id && savedRecord(id);
        if (id) {
            const blocked = palisadeReplacementBlock(old);
            if (blocked) { say(blocked); return; }
            if (JSON.stringify(anchors) !== JSON.stringify(old.anchors) || shapeKind !== savedCurveShape(old)) {
                say('Apply or cancel outline edits before changing construction.');
                return;
            }
            endInsertion();
            moving = false;
            extendFrom = null;
            manualBarrierApply = true;
        }
        constructionPreferences.set(current, current === 'wood' ? profile.palisade
            : current === 'stone' ? monolithProfile() : profile.modularBarrier);
        delete profile.palisade;
        delete profile.modularBarrier;
        delete profile.monolith;
        const prior = constructionPreferences.get(next);
        placeableStyle.value = 'wood';
        if (next === 'wood') profile.palisade = prior ?? defaultDrawProfile('palisade').palisade;
        else if (next === 'stone') {
            const stone = prior ?? { barrier: true, ref: MENHIR_UPRIGHTS[0].ref, gap: 0.14 };
            profile.monolith = stone;
            showMonolithProfile(stone);
        } else {
            const span = MODULAR_BARRIERS[next].spans[0];
            profile.modularBarrier = prior ?? { style: next, span };
        }
        design = { ...design, profile };
        if (!anchors.length) shapeKind = 'road';
        selectedGateId = '';
        palisadeError = palisadeFitFailure = palisadeDragNotice = palisadeNoticeSignature = '';
        showProfile();
        redraw();
    };

    const precisionInput = $('barrierPrecision');
    const palisadeInputs = [
        'palisadeSequence',
        'palisadeMode',
        'palisadeSeed',
        'palisadeLower',
        'palisadeOffsets',
        'palisadeGap',
        'palisadeSize',
        'palisadeTop',
        'palisadeLean',
        'palisadeAngleImperfection',
    ].map($);
    const bermMode = $('palisadeBermMode'),
        bermHeight = $('palisadeBermHeight'),
        bermWidth = $('palisadeBermWidth'),
        bermBias = $('palisadeBermBias'),
        bermCrest = $('palisadeBermCrestWidth'),
        bermShift = $('palisadeBermShift');
    const bermInputs = [bermMode, bermHeight, bermWidth, bermBias, bermCrest, bermShift];
    const leanOptions = () => ctx.leanOptions?.() ?? leanTargetOptions(sheet());
    const leanEnabled = () => leanOptions().leanQualified === true;
    const gapSlider = $('palisadeGap'),
        gapExact = $('palisadeGapExact'),
        gapValue = $('palisadeGapValue');
    const fitEndButton = $('palisadeFitEnd');
    let palisadeError = '',
        palisadeDragNotice = '',
        palisadeNoticeSignature = '',
        palisadeFitFailure = '',
        palisadeGateReference = null,
        selectedGateId = '';
    const gateList = $('palisadeGateList'),
        gateKind = $('palisadeGateKind'),
        gateBerm = $('palisadeGateBermMode'),
        gateDistance = $('palisadeGateDistance');
    const gateButtons = ['palisadeGateAdd', 'palisadeGateUpdate', 'palisadeGateRemove', 'palisadeGateAnchor'].map($);
    const quickGates = ['Foot', 'Double', 'Cart'].map(kind => [kind.toLowerCase(), $('palisadeGateQuick' + kind)]);
    const terrainDesign = () => isTerrainKind(design?.featureKind);
    const waterDesign = () => isWaterKind(design?.featureKind);
    const waterfallDesign = () => design?.featureKind === 'waterfall';
    const lakeDesign = () => design?.featureKind === 'lake';
    const coastDesign = () => design?.featureKind === 'coastline';
    const sectionDesign = () => lakeDesign() || coastDesign();
    const roadDesign = () => design?.featureKind === 'road';
    const designMaterial = () => {
        if (roadDesign()) return design.profile.paintMaterial ?? DEFAULT_ROAD_MATERIAL;
        if (terrainDesign()) return design.profile.paintMaterial;
        return waterDesign() ? design.profile.bedMaterial : null;
    };
    const drawMode = () => ctx.drawKind?.();
    const placeableStyle = $('placeableDrawStyle'),
        monolithLayout = $('monolithLayout'),
        monolithCount = $('monolithCount'),
        monolithUpright = $('monolithCircleUpright'),
        monolithGap = $('monolithCircleGap'),
        monolithStatus = $('monolithCircleStatus'),
        monolithTemplate = $('monolithTemplate'),
        monolithLintels = $('monolithLintels'),
        monolithFull = $('monolithFull'),
        monolithAge = $('monolithAge'),
        monolithImperfection = $('monolithImperfection'),
        monolithSeed = $('monolithSeed'),
        monolithScaleInput = $('monolithScale'),
        monolithLinkScale = $('monolithLinkScale');
    let monolithScale = 1, monolithLayoutScale = 1, monolithSpacingVariance = 0, monolithTemplateImperfection = 0;
    const monolithScaling = () => ({ scale: monolithScale, layoutScale: monolithLayoutScale, linkScale: !!monolithLinkScale.checked });
    for (const [value, { label }] of Object.entries(STONE_CIRCLE_TEMPLATES))
        monolithTemplate.append(el('option', { value, textContent: label }));
    const stoneOptions = MONOLITH_UPRIGHTS.map(asset => {
        const option = el('option', { value: asset.ref, textContent: asset.label });
        monolithUpright?.append(option);
        return { asset, option };
    });
    const stoneBarrier = () => design?.profile?.monolith?.barrier === true;
    const monolithMode = () => palisadeDesign() && (id ? !!design?.profile?.monolith : placeableStyle?.value === 'stone');
    const defaultMonolithRef = MONOLITH_UPRIGHTS[0].ref;
    monolithUpright.value = defaultMonolithRef;
    const monolithProfile = () => monolithTemplate.value
        ? {
            template: monolithTemplate.value, age: Number(monolithAge.value), ...monolithScaling(),
            ...(monolithUpright.value ? { ref: monolithUpright.value } : {}),
            imperfection: monolithTemplateImperfection, seed: monolithSeed.valueAsNumber,
            ...(monolithTemplate.value === 'stonehenge' && monolithLintels.checked ? { lintels: true } : {}),
            ...(monolithTemplate.value === 'stonehenge' && monolithFull.checked ? { full: true } : {}),
        }
        : {
            ref: monolithUpright.value, ...monolithScaling(),
            ...(stoneBarrier() && { barrier: true, spacingVariance: monolithSpacingVariance,
                age: Number(monolithAge.value), imperfection: Number(monolithImperfection.value), seed: monolithSeed.valueAsNumber }),
            ...(monolithLayout.value === 'count' ? { count: monolithCount.valueAsNumber } : { gap: monolithGap.valueAsNumber }),
        };
    const monolithOptions = () => ({ ...monolithProfile(), anchors, closed: closed() });
    async function verifyMonolithCatalogue(stone, work) {
        const assets = stone.barrier ? MENHIR_UPRIGHTS.filter(asset => asset.ref === stone.ref) : MONOLITH_ASSETS;
        const response = await api('/api/placeables');
        const list = response.ok ? (await json(response)).placeables : [];
        const rows = new Map((list ?? []).map(row => [row.row, row]));
        if (!assets.length || !assets.every(({ row, ref }) => rows.get(row)?.model === ref && rows.get(row).source !== null))
            throw new Error('The selected module catalogue is missing Finux Stone Monoliths R03.');
        work?.units(assets.length);
        await Promise.all(assets.map(async ({ ref }) => {
            const response = await api('/api/blueprint-model?kind=placeable&resref=' + ref);
            if (!response.ok || (await json(response)).model !== ref)
                throw new Error('The selected module blueprint does not resolve: ' + ref);
            work?.checked();
        }));
    }
    async function verifyCedarCatalogue(profile, work) {
        const response = await api('/api/placeables');
        const rows = response.ok ? (await json(response)).placeables : [];
        const catalogue = Object.values(CEDAR_BLUEPRINTS).map((ref, i) => [ref, 'placeable', 16971 + i]);
        if (profile?.cedarGateBay != null) catalogue.push([CEDAR_GATE.frame, 'placeable', 16975], [CEDAR_GATE.leaf, 'door']);
        work?.units(catalogue.length);
        await Promise.all(catalogue.map(async ([ref, kind, appearance]) => {
            if (appearance !== undefined && !rows?.some(row => row.row === appearance && row.model === ref && row.source !== null))
                throw new Error('The selected module catalogue is missing Cedar model ' + ref + ' at row ' + appearance + '.');
            const blueprint = await api('/api/blueprint-model?kind=' + kind + '&resref=' + ref);
            if (!blueprint.ok || (await json(blueprint)).model !== ref)
                throw new Error('The selected module blueprint does not resolve: ' + ref);
            work?.checked();
        }));
    }
    async function verifyModularCatalogue(plan, work) {
        const refs = new Set(plan.poses.map(p => p.blueprint));
        work?.units(refs.size);
        await Promise.all([...refs].map(async ref => {
            const response = await api('/api/blueprint-model?kind=placeable&resref=' + ref);
            if (!response.ok || (await json(response)).model !== ref)
                throw new Error('The selected module lacks this modular barrier piece: ' + ref);
            work?.checked();
        }));
    }
    function saveMonolithSetting() {
        redraw();
        settlePalisade();
    }
    monolithFull.onchange = monolithLintels.onchange = saveMonolithSetting;
    monolithTemplate.onchange = () => {
        monolithFull.checked = monolithLintels.checked = monolithTemplate.value === 'stonehenge';
        monolithUpright.value = monolithTemplate.value ? '' : monolithUpright.value || defaultMonolithRef;
        if (monolithTemplate.value && !anchors.length && !closed()) shapeKind = 'circle';
        saveMonolithSetting();
    };
    monolithAge.oninput = monolithImperfection.oninput = monolithSeed.oninput = redraw;
    monolithAge.onchange = monolithImperfection.onchange = monolithSeed.onchange =
        monolithLinkScale.onchange = saveMonolithSetting;
    monolithScaleInput.oninput = () => {
        const next = +monolithScaleInput.value / 100;
        if (monolithLinkScale.checked && anchors.length > 1) {
            const xs = anchors.map(p => p.x), ys = anchors.map(p => p.y);
            const x = (Math.min(...xs) + Math.max(...xs)) / 2;
            const y = (Math.min(...ys) + Math.max(...ys)) / 2;
            const ratio = next / monolithScale;
            monolithLayoutScale *= ratio;
            anchors = anchors.map(p => ({
                x: x + (p.x - x) * ratio,
                y: y + (p.y - y) * ratio,
                ...Object.fromEntries(['incoming', 'outgoing'].filter(key => p[key]).map(key => [key, {
                    x: p[key].x * ratio, y: p[key].y * ratio,
                }])),
            }));
        }
        monolithScale = next;
        redraw();
    };
    monolithScaleInput.onchange = settlePalisade;
    if (placeableStyle) {
        placeableStyle.onchange = monolithGap.oninput = monolithCount.oninput = redraw;
        monolithLayout.onchange = monolithUpright.onchange = monolithGap.onchange = monolithCount.onchange =
            saveMonolithSetting;
    }
    const shapePrefs = { kind: 'freeform', filled: true, radius: null, strength: null };
    let radius = Math.min(50, +ctx.sizeIn.value);
    let enabled = false,
        anchors = [],
        selected = -1,
        id = null,
        base = null;
    const kind = $('paintCurveKind'),
        moveShape = $('paintCurveMove'),
        corner = $('paintCurveCorner'),
        smooth = $('paintCurveSmooth');
    const countInput = $('paintCurveStartingNodes'),
        countLabel = $('paintCurveStartingNodesLabel'),
        countHint = $('paintCurveStartingNodesHint');
    const fillInput = $('paintCurveFill'),
        fillLabel = $('paintCurveFillLabel');
    const presets = [...curveGeometry.SHAPE_PRESETS, curveGeometry.OPEN_RECTANGLE, curveGeometry.ANGULAR_CURVE];
    const zigzagToggle = $('angularFenceEnabled'), zigzagTurn = $('angularFenceTurn'), zigzagLead = $('angularFenceLead');
    const rigidAngular = () => !!modularProfile() || cedarDesign();
    const zigzag = () => shapeKind === curveGeometry.ANGULAR_CURVE.id;
    const zigzagAvailable = () => !dryStoneProfile() && palisadeDesign() && (!modularProfile() || modularCornerShape(modularProfile(), 'open-zigzag')) &&
        (!monolithMode() || stoneBarrier());
    const openShape = () => curveGeometry.isOpenBarrierShape(shapeKind);
    const splineWattle = () => modularProfile()?.style === 'wattle' && shapeKind === WATTLE_SPLINE;
    const discreteHandles = () => !splineWattle() && !cedarAngular() && (!!modularProfile() || openShape());
    const cedarAngular = () => cedarDesign() && zigzag();

    const angular = () => shapeKind === 'open-polyline';
    // Road/stream profiles retain their automatic tangents; named curved
    // templates also retain their explicitly requested geometry.
    const straightDraw = () => !!design && !['road','stream'].includes(design.featureKind) && !splineWattle();
    const explicitBezier = () => straightDraw() && !dryStoneProfile() && !discreteHandles() && !generated();
    const preset = id => presets.find(p => p.id === id);
    const counts = Object.fromEntries(presets.map(p => [p.id, String(p.defaultNodes)]));
    kind.replaceChildren(
        el('option', { value: 'road', textContent: 'Open spline' }),
        el('option', { value: WATTLE_SPLINE, textContent: 'Open spline' }),
        el('option', { value: 'open-polyline', textContent: 'Open angled run' }),
        el('option', { value: 'freeform', textContent: 'Closed freeform' }),
        ...presets.map(p => el('option', { value: p.id, textContent: p.label })),
    );
    let shapeKind = 'road',
        filledShape = true,
        moving = false,
        inserting = false,
        extendFrom = null,
        ghost = null;
    const generated = () => !cedarAngular() && !!preset(shapeKind);
    const closed = () => shapeKind !== 'road' && !openShape();
    const fill = () => closed() && filledShape && !palisadeDesign() && !monolithMode();
    const limit = () => dryStoneProfile() ? 20 : endpointModular() ? 2 : (closed() ? MAX_FILL_ANCHORS : MAX_ANCHORS);
    const cornerModular = () => modularCornerShape(modularProfile(), shapeKind);
    const regularModular = () => modularRegularShape(modularProfile(), shapeKind);
    const endpointModular = () => modularProfile() && (!cornerModular() || shapeKind === 'road');
    const modularRecord = () => ({ anchors, profile: design.profile, closed: closed(), shapePreset: shapeKind });
    const modularFit = value => modularProfile()?.style === 'wattle' ? 0.6 : value;
    const minimum = () => (dryStoneProfile() && zigzag() ? 3 : zigzag() && !cedarAngular() ? 5 : shapeKind === 'open-rectangle' ? 4 : closed() ? (dryStoneProfile() && preset(shapeKind) ? preset(shapeKind).minNodes : 3) : 2);
    const cornerPoint = (x, y) => ({ x, y, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 } });
    let path = [],
        targets = [],
        drag = null,
        pending = null,
        listed = null,
        loadedDraft = null,
        draftId = null,
        retry = null,
        cullPreview = null;
    const sheet = ctx.area;
    const currentFallContext = () => ({ ...(ctx.waterfallContext?.() ?? { revision: 0, session: null }), area: sheet() });
    const savedRecord = identity => waterfallIdentity(identity)
        ? waterfallDraftRecord(sheet(), identity)
        : sheet().paintCurves.find(c => c.id === identity);
    const editing = () => ['paint', 'select'].includes(ctx.tool());
    const extendFence = $('paintCurveExtend');
    const addNode = $('paintCurveAddNode'),
        removeNode = $('paintCurveRemoveNode'),
        deleteRoad = $('paintCurveDelete'),
        repaintRoadButton = $('paintCurveRepaint');
    const cullButton = $('paintCurveCull'), cullPanel = $('paintCurveCullPreview');
    const draftSignature = () =>
        JSON.stringify(
            design
                ? [design, anchors, shapeKind, fill(), monolithMode() ? monolithProfile() : null, loopBreakDraft || null]
                : [design, anchors, shapeKind, fill(), fill() ? 1 : radius, fill() ? 1 : +ctx.strengthIn.value, ctx.paintTexture()],
        );
    const curveLabel = () => dryStoneProfile() ? 'dry-stone wall' : modularKit()?.label ?? (cedarDesign() ? 'cedar rail fence' : stoneBarrier() ? 'stone palisade' : monolithMode() ? 'megalith' : design?.featureKind ?? (closed() ? 'shape' : 'road'));
    const generationKind = () =>
        !dryStoneProfile() && (drawGenerates(design?.featureKind) || (terrainDesign() && (designMaterial() !== null || design.profile.cliffGeometry === true)))
            ? design.featureKind
            : null;
    const savedGeneration = () => !!(id && sheet().paintCurves.find(c => c.id === id)?.generation);
    const layerBlocked = () => {
        const a = sheet();
        if (waterfallDesign()) return a.canvas || !waterfallLayersWritable(stateOf(a).layers);
        const old = a.paintCurves.find(c => c.id === id);
        const l = old ? curveLayer(a, old) : stateOf(a).layers.find(l => l.id === (design?.layerId ?? 'base'));
        if (
            !l &&
            !old &&
            ((terrainDesign() && design.layerId === TERRAIN_LAYER.id) || (palisadeDesign() && design.layerId === PALISADE_LAYER.id))
        )
            return false;
        return !l?.visible || l.locked;
    };
    const autoSaved = () => !!id && palisadeDesign() && !dryStoneProfile() && !legacyCedarGuide && !manualBarrierApply;
    const auto = new PalisadeAutoApply({
        beforeBuild() {
            autoProgress = progress.begin();
            autoProgress.phase('Checking the barrier fit…');
            refreshDelete();
            return beforeBarrierWork();
        },
        blocked(intent) {
            if (!enabled || !editing() || !autoSaved() || sheet() !== intent.area || id !== intent.id)
                return 'The selected barrier or map changed. Reopen it first.';
            if (ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()))
                return 'Map or layer is read-only, hidden, locked or disconnected. Retry after restoring access.';
            return '';
        },
        version: intent =>
            sheet() === intent.area && id === intent.id ? sheet().paintCurves.find(c => c.id === intent.id)?.version : undefined,
        build(intent) {
            const a = intent.area,
                old = a.paintCurves.find(c => c.id === intent.id);
            if (!old || old.version !== base) throw new Error('This barrier changed. Reopen it first.');
            const curve = {
                id,
                base,
                version: crypto.randomUUID(),
                anchors: intent.anchors,
                ...intent.design,
                authoringOnly: true,
                generate: true,
                ...(intent.closed ? { closed: true } : {}),
                ...(intent.shapePreset !== 'road' ? { shapePreset: intent.shapePreset } : intent.design.profile.cedarRail ? { shapePreset: null } : {}),
            };
            // Revalidate exact ownership, catalogue and obstructions against
            // the authoritative predecessor, not against an optimistic map.
            preparePalisade(a, old, curve, ctx.thingsTool?.originals ?? [], leanOptions());
            return { type: 'brush', tool: 'paint', radius: Math.max(0.5, Math.min(50, curve.profile.width / 2)), strength: 1, curve };
        },
        submit(command) {
            const { curve } = command, a = sheet();
            const work = autoProgress ?? (autoProgress = progress.begin());
            const run = () => {
                if (a !== sheet() || curve.id !== id || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()))
                    throw new Error('The selected barrier or map changed. Reopen it first.');
                return submit(command, curve.version);
            };
            const apply = () => {
                work.phase(ctx.sharedBarrierApply?.() ? 'Waiting for the shared editor to apply the barrier…' : 'Applying the barrier and updating the map…');
                const frame = beforeBarrierWork();
                return frame ? frame.then(run) : run();
            };
            const stone = curve.profile.monolith;
            const previous = a.paintCurves.find(c => c.id === curve.id)?.profile?.monolith;
            if (!curve.profile.cedarRail && !curve.profile.modularBarrier &&
                !(stone && (stone.ref !== previous?.ref || stone.template !== previous?.template))) return apply();
            work.phase('Looking up the required models…');
            const verify = curve.profile.modularBarrier ? verifyModularCatalogue(planModularBarrier(a, curve), work)
                : curve.profile.cedarRail ? verifyCedarCatalogue(curve.profile, work)
                : verifyMonolithCatalogue(stone, work);
            return verify.then(apply);
        },
        applied(intent, version) {
            autoProgress?.clear();
            autoProgress = null;
            const current = sheet().paintCurves.find(c => c.id === intent.id);
            base = version;
            loadedDraft = intent.signature;
            retry = null;
            const currentDraft = draftSignature() === intent.signature;
            if (!drag && !auto.queue.length && currentDraft && current) syncPalisade(current);
            // An earlier receipt must not replace feedback for a newer draft.
            if (currentDraft) say(monolithMode() ? 'Standing stones and spline saved.' : 'Palisade edit applied.');
        },
        state() {
            if (auto.flight?.acknowledged) autoProgress?.phase('Waiting for the saved edit…');
            redraw();
        },
        error(message) {
            (autoProgress ?? progress.begin()).fail(message);
            autoProgress = null;
            say(message);
        },
    });
    function syncPalisade(record) {
        base = record.version;
        design = {
            featureKind: record.featureKind,
            layerId: curveLayer(sheet(), record).id,
            profile: { ...defaultDrawProfile(record.featureKind), ...structuredClone(record.profile) },
        };
        placementPresses.length = 0;
        anchors = structuredClone(record.anchors);
        showMonolithProfile(record.profile?.monolith);
        shapeKind = savedCurveShape(record);
        if (zigzag() && zigzagTurn) zigzagTurn.value = String(cedarAngular() ? design.profile.cedarAngularTurn ?? 45 : curveGeometry.angularFenceTurn(anchors));
        if (zigzag() && !rigidAngular() && anchors.length >= 2) requestedAngularLead =
            Math.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y);
        filledShape = !!record.fill;
        radius = record.radius;
        selected = Math.min(selected, anchors.length - 1);
        palisadeDragNotice = palisadeNoticeSignature = palisadeFitFailure = '';
        palisadeGateReference = structuredClone(anchors);
        loadedDraft = draftSignature();
        showProfile();
    }
    function observedOwnFlight() {
        return (
            auto.flight &&
            sheet() === auto.flight.intent.area &&
            id === auto.flight.intent.id &&
            sheet().paintCurves.find(c => c.id === id)?.version === auto.flight.command.curve.version
        );
    }
    function currentPalisadeBase() {
        return observedOwnFlight() ? auto.flight.command.curve.version : base;
    }
    function settlePalisade() {
        if (!autoSaved() || drag || palisadeError || anchors.length < minimum()) return;
        const signature = draftSignature();
        const savedDesign = structuredClone(design);
        if (monolithMode()) savedDesign.profile.monolith = monolithProfile();
        auto.enqueue(
            { signature, area: sheet(), id, anchors: structuredClone(anchors), design: savedDesign, closed: closed(), shapePreset: shapeKind },
            loadedDraft,
        );
    }
    function operation(c) {
        const signature = JSON.stringify(c);
        if (retry?.signature === signature) return retry.command;
        const version = crypto.randomUUID();
        const command = { ...c, curve: { ...c.curve, version } };
        retry = { signature, command };
        return command;
    }
    function savedRoadBlock(action = 'deleting') {
        if (!enabled || !editing() || !id) return `Choose a saved ${curveLabel()}. Escape cancels an unsaved preview.`;
        if (pending || auto.hasWork || drag || inserting || extendFrom !== null) return `Finish the ${curveLabel()} edit in progress before ${action}.`;
        if (ctx.readOnly?.() || layerBlocked()) return 'This map or layer is read-only, hidden or locked.';
        if (ctx.connected && !ctx.connected()) return `Reconnect to the shared map before ${action}.`;
        if (savedRecord(id)?.version !== base)
            return `This ${curveLabel()} changed. Reopen it before ${action}.`;
        if (draftSignature() !== loadedDraft)
            return `Apply or cancel the ${curveLabel()} draft before ${action} the saved ${curveLabel()}.`;
        return '';
    }
    const cullBlock = () => savedRoadBlock('culling') || splineCullBlock(sheet(), savedRecord(id));
    function refreshCull() {
        if (!cullButton) return;
        cullButton.hidden = waterfallDesign();
        const blocked = cullButton.hidden ? 'Waterfall geometry is preserved.' : cullBlock();
        if (blocked || cullPreview?.area !== sheet() || cullPreview?.id !== id || cullPreview?.base !== base) cullPreview = null;
        cullButton.disabled = !!blocked || !!cullPreview;
        cullButton.title = blocked || 'Preview removing only redundant spline handles.';
        cullButton.setAttribute('aria-expanded', String(!!cullPreview));
        cullPanel.hidden = !cullPreview;
    }
    function refreshCount() {
        countLabel.hidden = !generated() || zigzag();
        countHint.hidden = zigzag() || !generated() && shapeKind !== 'freeform';
        if (zigzag()) return;
        countInput.disabled = !generated() || !!id || !!pending || anchors.length > 0;
        if (!generated()) {
            countHint.textContent = 'Freeform nodes are placed by clicking the outline.';
            return;
        }
        countInput.min = preset(shapeKind).minNodes;
        countInput.disabled ||= shapeKind === 'open-rectangle' || regularModular();
        if (regularModular()) counts[shapeKind] = String(preset(shapeKind).minNodes);
        countInput.max = dryStoneProfile() ? limit() : MAX_FILL_ANCHORS;
        if (dryStoneProfile() && !anchors.length && Number(counts[shapeKind]) > limit()) counts[shapeKind] = String(limit());
        if (countInput.value !== counts[shapeKind]) countInput.value = counts[shapeKind];
        try {
            const n = startingNodeCount(shapeKind, countInput.value);
            if (dryStoneProfile() && n > limit()) throw new Error(`Maximum ${limit()} anchors for dry-stone walls.`);
            const detail = ['ellipse', 'circle'].includes(shapeKind) ? ` · ${+(360 / n).toFixed(3)}° per node` : '';
            countHint.textContent = `${preset(shapeKind).label}: ${n} starting nodes${detail}. ${anchors.length ? 'Locked for this draft.' : 'Set before the first corner.'}`;
            countInput.setAttribute?.('aria-invalid', 'false');
        } catch (err) {
            countHint.textContent = err.message;
            countInput.setAttribute?.('aria-invalid', 'true');
        }
    }
    function insertionBlock() {
        if (legacyCedarGuide) return 'Preview a replacement guide before editing its nodes.';
        if (!enabled || !editing()) return 'Open a curve first.';
        if (pending || drag) return 'Finish the current curve edit first.';
        if (constructionPreview()) return finishConstruction;
        if (ctx.readOnly?.() || layerBlocked()) return 'This map or layer is read-only, hidden or locked.';
        if (ctx.connected && !ctx.connected()) return 'Reconnect before adding a node.';
        if (id && savedRecord(id)?.version !== currentPalisadeBase())
            return 'This curve changed. Reopen it first.';
        if (anchors.length < minimum()) return 'Place the outline before adding a node.';
        if (generated()) return dryStoneProfile() && !openShape() ? 'This fitted shape uses its preset nodes. Resize its outline instead.' : 'Choose Closed freeform to edit individual nodes.';
        if (anchors.length >= limit()) return `Maximum ${limit()} anchors`;
        return '';
    }
    function clearGhost() {
        if (!ghost) return;
        ghost.removeFromParent();
        ghost.geometry.dispose();
        ghost.material.dispose();
        ghost = null;
    }
    function endInsertion() {
        inserting = false;
        clearGhost();
        if (canvas.style?.cursor === 'crosshair' && ctx.tool() === 'select') canvas.style.cursor = '';
    }
    const hasDraft = () =>
        enabled && (straightBayArmed || !!armedWallFeature || !!pending || auto.hasWork || !!drag || inserting || extendFrom !== null || (anchors.length > 0 && (!id || draftSignature() !== loadedDraft)));
    function showProfile() {
        if (!profilePanel || !design) return;
        for (const [key, input] of Object.entries(profileFields)) {
            if (key === 'blocking') input.checked = design.profile[key];
            else input.value = design.profile[key];
        }
        const p = design.profile;
        if (levelGround) levelGround.checked = !!p.levelGround;
        if (cliffGeometry) cliffGeometry.checked = !!p.cliffGeometry;
        if (cliffRough) cliffRough.value = p.rough ?? 1;
        if (cliffFalloff) cliffFalloff.value = p.falloff ?? '';
        if (woodenDesign() && palisadePanel) {
            const s = p.palisade;
            const [sequence, modeInput, seed, lower, offsets, gapInput, sizeInput, topInput] = palisadeInputs;
            const named = stakeChoiceState(s.variants);
            sizeInput.value = named.size;
            topInput.value = named.top;
            syncGap(s.gapCm ?? -2.5);
            showLeanProfile(s);
            showBermProfile(s);
            sequence.value = s.variants.map(v => v.slice(-3)).join(',');
            modeInput.value = s.mode;
            seed.value = s.seed;
            lower.value = s.lower;
            offsets.value = s.offsets.map(([i, z]) => i + 1 + ':' + z).join(',');
            refreshGateList();
            $('palisadeVariants').textContent =
                named.size === 'custom'
                    ? 'Saved custom sequence (' + s.variants.length + ' entries). Edit in Advanced or choose a named size.'
                    : s.variants.length + ' matching stake ' + (s.variants.length === 1 ? 'variant' : 'variants');
        }
        if (waterfallDesign()) {
            profileFields.height.value = p.fallHeight;
            fallSound.checked = p.fallSound;
        }
        $('drawHeightLabel').textContent = waterfallDesign() ? 'Drop height (m; 0 = to ground)' : coastDesign()
            ? 'Seaward maximum depth (m)'
            : lakeDesign()
              ? 'Natural maximum depth (m)'
              : waterDesign()
                ? 'Depth (m)'
                : 'Height (m)';
        paintPlacement.value = p.paintPlacement ?? 'centre';
        if (roadDesign() || terrainDesign() || waterDesign()) {
            const texture = designMaterial() ?? '';
            if (!Array.from(drawMaterial.children).some(o => o.value === texture))
                drawMaterial.append(el('option', { value: texture, textContent: texture || 'No paint' }));
            const noPaint = Array.from(drawMaterial.children).find(o => o.value === '');
            if (noPaint) noPaint.disabled = roadDesign();
            drawMaterial.value = texture;
        }
        waterMode.value = p.waterMode ?? 'dry';
        waterLevel.value = p.waterLevel ?? '';
        bankWidth.value = p.bankWidth ?? 4;
        depthPreset.value = p.depthPreset ?? 'bell-v1';
        capDepth.value = p.capDepth ?? Math.min(1, p.height);
        seaSide.value = p.seaSide ?? 'left';
    }
    function readFallProfile() {
        const height = profileFields.height.value === '' ? NaN : Number(profileFields.height.value);
        if (!Number.isFinite(height) || height < 0 || height > 200) throw new Error('Waterfall drop must be 0–200 m.');
        return { ...design.profile, fallHeight: height, fallSound: fallSound.checked };
    }
    function changeProfile(final, changingControl) {
        if (!design || pending || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return;
        if (waterfallDesign()) {
            try {
                const profile = readFallProfile();
                profiles.remember('waterfall', profile);
                design = { ...design, profile };
                redraw();
            } catch (err) {
                if (final) say(err.message);
            }
            return;
        }
        const profile = {
            ...design.profile,
            width: Number(profileFields.width.value),
            height: Number(profileFields.height.value),
            density: Number(profileFields.density.value),
            side: profileFields.side.value,
            blocking: profileFields.blocking.checked,
        };
        if (roadDesign()) {
            profile.paintMaterial = drawMaterial.value || DEFAULT_ROAD_MATERIAL;
            if (levelGround) profile.levelGround = levelGround.checked;
        }
        if (design.featureKind === 'cliff' && cliffGeometry) {
            profile.cliffGeometry = cliffGeometry.checked;
            profile.rough = cliffRough?.value === '' ? NaN : Number(cliffRough?.value ?? 1);
            profile.falloff = !cliffFalloff || cliffFalloff.value === '' ? null : Number(cliffFalloff.value);
        }
        if (terrainDesign()) {
            profile.paintPlacement = paintPlacement.value;
            profile.paintMaterial = drawMaterial.value || null;
        }
        if (waterDesign()) {
            profile.bedMaterial = drawMaterial.value || null;
            profile.waterMode = waterMode.value;
            profile.waterLevel = waterLevel.value === '' ? null : Number(waterLevel.value);
            if (profile.waterMode === 'source' && profile.waterLevel === null && waterMode === changingControl) {
                const a = sheet(),
                    point = anchors[0] ?? { x: a.sizeX / 2, y: a.sizeY / 2 };
                profile.waterLevel = a.heightAt(point.x, point.y);
                waterLevel.value = profile.waterLevel;
            }
        }
        if (sectionDesign()) profile.bankWidth = bankWidth.value === '' ? NaN : Number(bankWidth.value);
        if (lakeDesign()) {
            profile.depthPreset = depthPreset.value;
            if (profile.depthPreset !== design.profile.depthPreset) {
                if (isAnalyticLakePreset(profile.depthPreset)) delete profile.depthPoints;
                else profile.depthPoints = depthPointsFor(profile.depthPreset);
            }
            if (profile.depthPreset === 'capped-bell-v1') profile.capDepth = capDepth.value === '' ? NaN : Number(capDepth.value);
            else delete profile.capDepth;
        }
        if (coastDesign()) profile.seaSide = seaSide.value;
        if (!validDrawProfile(profile) || ['width', 'height', 'density'].some(k => profileFields[k].value === '')) {
            // An input event can contain a temporary empty or out-of-range
            // number while typing. Keep the last valid profile until change.
            if (final) {
                say('Invalid design profile');
                showProfile();
            }
            return;
        }
        profiles.remember(design.featureKind, profile);
        design = { ...design, profile };
        redraw();
    }
    if (profilePanel) {
        for (const input of [
            ...Object.values(profileFields),
            ...reliefInputs,
            paintPlacement,
            drawMaterial,
            waterMode,
            waterLevel,
            bankWidth,
            depthPreset,
            capDepth,
            seaSide,
            fallSound,
        ]) {
            // Capture valid edits immediately, not just on focus loss: a Draw
            // switch reuses these same DOM controls for a different profile.
            input.oninput = () => changeProfile(false, input);
            input.onchange = () => changeProfile(true, input);
        }
    }
    function showLeanProfile(s) {
        const input = $('palisadeLean'), value = $('palisadeLeanValue');
        const imperfection = $('palisadeAngleImperfection');
        if (input) input.value = String(s.leanDeg ?? 0);
        if (value) value.textContent = ((s.leanDeg ?? 0) > 0 ? '+' : '') + (s.leanDeg ?? 0) + '°';
        if (imperfection) imperfection.value = String(s.angleImperfection ?? s.tilt ?? 0);
        showAngleRange(s.leanDeg ?? 0, s.angleImperfection ?? s.tilt ?? 0, !!s.tilt);
        const hint = $('palisadeAnglesHint');
        if (hint) hint.textContent = leanEnabled()
            ? (closed() ? '+ leans inward, − outward. ' : '+ leans left, − right. ') +
              'Imperfection varies lean and side-to-side tilt independently. Clearance can reduce the variation.'
            : 'Lean and angle variation are disabled here: this map is not the qualified lean test area.';
    }
    function showAngleRange(lean, strength, oldTilt = false) {
        const output = $('palisadeAngleImperfectionValue');
        if (!output) return;
        const degrees = value => (+value.toFixed(1)) + '°';
        const [min, max] = leanRange(lean, LEAN_VARIATION_MAX_DEG * strength / 100);
        const tilt = degrees(TILT_MAX_DEG * strength / 100);
        output.textContent = strength + '%';
        $('palisadeAngleImperfection').setAttribute('aria-valuetext', !strength ? '0%, fixed angles' : oldTilt ? strength + '%, tilt only ±' + tilt :
            strength + '%, ' + degrees(min) + ' to ' + degrees(max) + ' lean, ±' + tilt + ' tilt');
    }
    function showBermProfile(s) {
        const { berm } = s;
        const limits = bermLimits(s);
        bermMode.value = berm?.mode ?? '';
        $('palisadeBermFields').hidden = !berm;
        bermHeight.min = String(limits.minHeight);
        bermHeight.value = String(berm?.height ?? Math.max(0.8, limits.minHeight));
        bermWidth.min = String(limits.minWidth);
        bermWidth.value = String(berm?.width ?? limits.minWidth);
        bermBias.value = String(berm?.bias ?? 0);
        bermCrest.value = String(berm?.crestWidth ?? '');
        bermCrest.placeholder = limits.crest.toFixed(2);
        bermShift.value = String(berm?.crestShift ?? 0);
        showBermBias();
        showBermShift();
        $('palisadeBermHint').textContent = 'Footing minimum: ' + limits.minHeight + ' m high and ' + limits.minWidth +
            ' m wide. Shift the crest behind the wall to plant stakes on the front slope. ' +
            (berm?.mode === 'fresh' ? 'Paints exposed dirt.' : 'Restores the surface beneath any generated dirt.');
    }
    function showBermBias() {
        const bias = Number(bermBias.value);
        const side = bias > 0 ? (closed() ? 'outside' : 'right') : (closed() ? 'inside' : 'left');
        $('palisadeBermBiasValue').textContent = bias === 0 ? 'Even' : (bias > 0 ? '+' : '−') + Math.abs(bias) + '%';
        bermBias.setAttribute('aria-valuetext', bias === 0 ? 'Even' : Math.abs(bias) + '% steeper ' + side);
    }
    bermBias.oninput = showBermBias;
    function showBermShift() {
        const shift = Number(bermShift.value);
        const side = shift > 0 ? (closed() ? 'inside' : 'left') : (closed() ? 'outside' : 'right');
        $('palisadeBermShiftValue').textContent = shift ? (shift > 0 ? '+' : '−') + Math.abs(shift) + '%' : 'Centred';
        bermShift.setAttribute('aria-valuetext', shift ? Math.abs(shift) + '% ' + side : 'Centred');
    }
    bermShift.oninput = showBermShift;
    function fittedBerm(s, berm) {
        if (!berm.mode) return undefined;
        const limits = bermLimits(s);
        const crestWidth = berm.crestWidth === undefined ? undefined : Math.max(berm.crestWidth, limits.crest);
        return {
            ...berm,
            height: Math.max(berm.height, limits.minHeight),
            width: Math.max(berm.width, limits.minWidth, crestWidth ?? 0),
            crestWidth,
        };
    }
    for (const input of bermInputs)
        input.onchange = () => {
            if (!woodenDesign() || input.disabled || drag) return;
            try {
                if (bermMode.value && (!bermHeight.value || !bermWidth.value)) throw new Error('Enter a berm height and width.');
                const s = design.profile.palisade;
                const berm = fittedBerm(s, {
                    mode: bermMode.value,
                    height: Number(bermHeight.value),
                    width: Number(bermWidth.value),
                    bias: Number(bermBias.value),
                    crestWidth: bermCrest.value === '' ? undefined : Number(bermCrest.value),
                    crestShift: Number(bermShift.value),
                });
                const palisade = palisadeSettings({ ...s, berm });
                design = { ...design, profile: { ...design.profile, palisade } };
                palisadeFitFailure = palisadeDragNotice = palisadeNoticeSignature = '';
                showProfile();
                redraw();
                settlePalisade();
            } catch (err) {
                say(err.message);
                showProfile();
            }
        };
    const gapStep = value => Math.max(-100, Math.min(1000, Math.round(value * 10))) / 10;
    function syncGap(value) {
        if (gapSlider) gapSlider.value = String(value);
        if (gapExact) gapExact.value = String(value);
        if (gapValue) gapValue.textContent = (value > 0 ? '+' : '') + value + ' cm';
        $('palisadeSpacingHint').textContent =
            value > 0
                ? 'Positive: nominal opening; collision clearance may be smaller.'
                : value < 0
                  ? 'Negative: nominal overlap.'
                  : 'Zero: nominal edge contact, not mesh-contact proof.';
    }
    const gapEditable = () =>
        woodenDesign() && !pending && !drag && !ctx.readOnly?.() && !layerBlocked() && (!ctx.connected || ctx.connected());
    function changeWoodSetting(input) {
        if (!woodenDesign() || pending || drag || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()))
            return;
        try {
            const [sequence, modeInput, seed, lower, offsets, gapInput, sizeInput, topInput, leanInput, angleInput] =
                palisadeInputs;
            let variants = design.profile.palisade.variants;
            if (input === sizeInput || input === topInput) {
                if (sizeInput.value === 'custom' && input === sizeInput) {
                    showProfile();
                    return;
                }
                if (sizeInput.value === 'custom') sizeInput.value = 'all';
                variants = namedStakeVariants(sizeInput.value, topInput.value);
            } else if (input === sequence) {
                variants = sequence.value.split(',').map(v => 'fx_palis' + v.trim());
            }
            const lowered = offsets.value.trim()
                ? offsets.value.split(',').map(v => {
                      const pair = v.split(':');
                      if (pair.length !== 2 || pair.some(x => !x.trim()))
                          throw new Error('Offsets must be stake:metres, e.g. 1:-0.30');
                      return [Number(pair[0]) - 1, Number(pair[1])];
                  })
                : [];
            if (seed.value === '' || lower.value === '') throw new Error('Enter seed and lowering range');
            if (input === gapInput) {
                const raw = String(gapInput.value).trim();
                if (!raw || !Number.isFinite(Number(raw))) throw new Error('Enter spacing in centimetres');
                const value = gapStep(Number(raw));
                if (value === (design.profile.palisade.gapCm ?? -2.5)) {
                    syncGap(value);
                    return;
                }
                gapInput.value = String(value);
            }
            const angleChange = input === leanInput || input === angleInput;
            if (angleChange && !leanEnabled()) {
                showProfile();
                return;
            }
            const rawLean = Number(leanInput?.value ?? 0);
            if (input === leanInput && !Number.isFinite(rawLean)) throw new Error('Enter signed lean degrees');
            if (input === leanInput && rawLean === (design.profile.palisade.leanDeg ?? 0)) {
                showProfile();
                return;
            }
            if (
                input === precisionInput &&
                100 - Number(precisionInput.value) === (design.profile.palisade.imperfection ?? 0)
            ) {
                showProfile();
                return;
            }
            const settings = {
                ...design.profile.palisade,
                variants,
                mode: modeInput.value,
                seed: Number(seed.value),
                lower: Number(lower.value),
                offsets: lowered,
                ...(input === gapInput ? { gapCm: String(gapInput.value).trim() === '' ? NaN : Number(gapInput.value) } : {}),
                ...(input === precisionInput ? { imperfection: 100 - Number(precisionInput.value) } : {}),
                ...(input === leanInput ? { leanDeg: rawLean } : {}),
                ...(input === angleInput ? { tilt: undefined, angleImperfection: Number(angleInput.value) } : {}),
            };
            const b = settings.berm;
            const palisade = palisadeSettings({ ...settings, berm: b && fittedBerm(settings, b) });
            design = { ...design, profile: { ...design.profile, palisade } };
            profiles.remember(design.featureKind, design.profile);
            showProfile();
            if (angleChange) {
                // A lean adjustment must not refit the spine.
                palisadeFitFailure = palisadeDragNotice = palisadeNoticeSignature = '';
            } else fitDraft();
            redraw();
            settlePalisade();
        } catch (err) {
            say(err.message);
            showProfile();
        }
    }
    if (palisadePanel)
        for (const input of palisadeInputs)
            if (input) input.onchange = () => changeWoodSetting(input);
    const leanInput = $('palisadeLean'), angleInput = $('palisadeAngleImperfection');
    if (angleInput) angleInput.oninput = () => {
        if (!angleInput.disabled) showAngleRange(Number(leanInput.value), Number(angleInput.value));
    };
    if (leanInput)
        leanInput.oninput = () => {
            if (!leanEnabled() || leanInput.disabled) return;
            const angle = Number(leanInput.value);
            $('palisadeLeanValue').textContent = (angle > 0 ? '+' : '') + angle + '°';
            showAngleRange(angle, Number(angleInput?.value ?? 0), !!design?.profile.palisade.tilt);
        };
    if (gapSlider) {
        // Range movement updates the readout only. Its change event settles
        // one edit through the same saved-curve path as the exact field.
        gapSlider.oninput = () => {
            if (gapEditable()) syncGap(gapStep(Number(gapSlider.value)));
        };
    }
    if (gapExact) {
        gapExact.onchange = () => {
            if (!gapEditable()) return;
            const raw = String(gapExact.value).trim(),
                value = Number(raw);
            if (!raw || !Number.isFinite(value) || value < -10 || value > 100) {
                say('Enter gap / overlap from −10 to +100 cm.');
                syncGap(design.profile.palisade.gapCm ?? -2.5);
                return;
            }
            syncGap(gapStep(value));
            gapSlider.onchange();
        };
    }
    const gateDraft = () => ({ anchors, profile: design.profile, closed: closed(), shapePreset: shapeKind });
    const gateMarkers = () => design?.profile.palisade?.gates ?? [];
    function refreshGateList() {
        if (!gateList || !palisadeDesign()) return;
        const markers = gateMarkers();
        const chosen = markers.find(g => g.id === selectedGateId);
        if (!chosen) selectedGateId = '';
        gateList.replaceChildren(
            el('option', { value: '', textContent: 'New gate marker' }),
            ...markers.map((g, i) =>
                el('option', { value: g.id, textContent: i + 1 + ' · ' + g.kind + ' @ ' + g.distance.toFixed(3) + ' m' + (g.bermMode === 'through' && design.profile.palisade.berm ? ' · Through berm' : '') }),
            ),
        );
        gateList.value = selectedGateId;
        if (chosen) {
            gateKind.value = chosen.kind;
            gateBerm.value = chosen.bermMode ?? 'on';
            gateDistance.value = String(chosen.distance);
        }
    }
    function validateGateDraft() {
        palisadeFitFailure = palisadeDragNotice = '';
        palisadeGateReference = structuredClone(anchors);
        try {
            palisadePlan();
        } catch (err) {
            palisadeFitFailure = err.message;
        }
        palisadeNoticeSignature = draftSignature();
        redraw();
    }
    function gateProposal(result, markerId) {
        design = { ...design, profile: result.record.profile };
        selectedGateId = markerId;
        palisadeGateReference = structuredClone(anchors);
        palisadeFitFailure = result.error;
        palisadeDragNotice = result.notice;
        palisadeNoticeSignature = draftSignature();
        refreshGateList();
        redraw();
        if (palisadeError || result.error) say('Gate placement rejected: ' + (palisadeError || result.error));
        else if (result.notice) say(result.notice);
        else say('Gate placement fits.');
    }
    function fitGate(record, markerId, station, maxSnap = 1) {
        return fitGateStation(sheet(), record, markerId, station, r => palisadePlan(r.anchors, { ...design, profile: r.profile }), maxSnap);
    }
    function quickGate(kind) {
        if (!woodenDesign() || pending || drag || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return;
        try {
            const r = gateDraft(),
                length = palisadeCourseLength(sheet(), r);
            const requested = selected >= 0 ? palisadeAnchorDistance(sheet(), r, selected) : length / 2;
            const station = requested > 0 && requested < length ? requested : length / 2;
            const markers = gateMarkers(),
                id = crypto.randomUUID();
            const positions = [0, ...markers.map(g => g.distance), length].sort((a, b) => a - b);
            const preferred = [station, ...positions.slice(1).map((s, i) => (s + positions[i]) / 2)];
            let fallback;
            for (const distance of preferred) {
                const candidate = {
                    ...r,
                    profile: {
                        ...r.profile,
                        palisade: palisadeSettings({
                            ...r.profile.palisade,
                            gates: [...markers, { id, kind, distance, ...(r.profile.palisade.berm && { bermMode: gateBerm.value }) }],
                        }),
                    },
                };
                const result = fitGate(candidate, id, distance, Math.min(length, 4));
                fallback ??= result;
                if (!result.error) {
                    gateProposal(result, id);
                    settlePalisade();
                    return;
                }
            }
            // Quick Add is atomic for a new or saved run. Keep the previous
            // valid fence and gate list when no proposed station fits.
            say('Gate placement rejected: ' + fallback.error);
        } catch (err) {
            say(err.message);
        }
    }
    for (const [kind, button] of quickGates) if (button) button.onclick = () => quickGate(kind);
    function gateAction(action) {
        if (!woodenDesign() || pending || drag || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return;
        try {
            const markers = gateMarkers();
            if (action === 'anchor') {
                if (selected < 0) throw new Error('Select a spline anchor first');
                gateDistance.value = String(palisadeAnchorDistance(sheet(), gateDraft(), selected));
                return;
            }
            let next;
            if (action === 'remove') {
                if (!markers.some(g => g.id === selectedGateId)) throw new Error('Select a gate marker first');
                next = markers.filter(g => g.id !== selectedGateId);
            } else {
                if (!gateDistance.value.trim()) throw new Error('Enter distance from the spline start in metres');
                const marker = {
                    id: action === 'add' ? crypto.randomUUID() : selectedGateId,
                    kind: gateKind.value,
                    distance: Number(gateDistance.value),
                    bermMode: design.profile.palisade.berm ? gateBerm.value
                        : markers.find(g => g.id === selectedGateId && action === 'update')?.bermMode,
                };
                if (action === 'update' && !markers.some(g => g.id === marker.id)) throw new Error('Select a gate marker first');
                next = action === 'add' ? [...markers, marker] : markers.map(g => (g.id === marker.id ? marker : g));
                // Validate before changing either the draft or its selection.
                const palisade = palisadeSettings({ ...design.profile.palisade, gates: next });
                const proposal = { ...design, profile: { ...design.profile, palisade } };
                if (action === 'add' && autoSaved()) palisadePlan(anchors, proposal);
                design = proposal;
                selectedGateId = marker.id;
                refreshGateList();
                validateGateDraft();
                settlePalisade();
                return;
            }
            const palisade = palisadeSettings({ ...design.profile.palisade, gates: next });
            design = { ...design, profile: { ...design.profile, palisade } };
            selectedGateId = '';
            gateDistance.value = '';
            refreshGateList();
            validateGateDraft();
            settlePalisade();
        } catch (err) {
            say(err.message);
        }
    }
    if (gateList && gateKind && gateDistance && gateButtons.every(Boolean)) {
        gateKind.replaceChildren(
            ...PALISADE_GATES.map(g =>
                el('option', { value: g.kind, textContent: g.kind + ' · ' + g.widthOpen.toFixed(2) + ' m opening' }),
            ),
        );
        gateBerm.onchange = () => {
            if (gateBerm.disabled || !selectedGateId) return;
            // The picker edits the selected marker in place. Check geometry
            // before accepting a new grade choice; on rejection restore it.
            try {
                const before = design.profile.palisade;
                const gates = gateMarkers().map(g => g.id === selectedGateId ? { ...g, bermMode: gateBerm.value } : g);
                const profile = { ...design.profile, palisade: palisadeSettings({ ...before, gates }) };
                palisadePlan(anchors, { ...design, profile });
                gateProposal({ record: { profile }, error: '', notice: '' }, selectedGateId);
                settlePalisade();
            } catch (err) {
                refreshGateList();
                say(err.message);
            }
        };
        gateList.onchange = () => {
            selectedGateId = gateList.value;
            refreshGateList();
            if (!selectedGateId) {
                gateDistance.value = '';
                gateBerm.value = 'on';
            }
            redraw();
        };
        ['add', 'update', 'remove', 'anchor'].forEach((action, i) => {
            gateButtons[i].onclick = () => gateAction(action);
        });
    }
    if (fitEndButton)
        fitEndButton.onclick = () => {
            if (fitEndButton.disabled || !woodenDesign()) return;
            try {
                const fit = fitStraightPalisadeEnd(sheet(), gateDraft(), 1, () => {}, leanOptions());
                // Validate the entire existing ownership and obstruction path
                // before replacing the local anchors.
                const old = sheet().paintCurves.find(c => c.id === id);
                if (id && old?.version !== currentPalisadeBase()) throw new Error('This palisade changed. Reopen it first.');
                preparePalisade(
                    sheet(),
                    old,
                    { ...gateDraft(), id: id ?? 'preview', anchors: fit.anchors },
                    ctx.thingsTool?.originals ?? [],
                    leanOptions(),
                );
                anchors = fit.anchors;
                selected = 1;
                palisadeFitFailure = '';
                palisadeDragNotice = 'Endpoint snapped ' + (fit.delta * 100).toFixed(2) + ' cm; opposite endpoint fixed.';
                palisadeNoticeSignature = draftSignature();
                redraw();
                say('Straight end adjusted by ' + (fit.delta * 100).toFixed(1) + ' cm.');
                settlePalisade();
            } catch (err) {
                say(err.message);
            }
        };
    const wallInputs = { cornerRadius: $('dryStoneCornerRadius'), exposedHeightFt: $('dryStoneHeight'), copingStyle: $('dryStoneCoping'),
        deterioration: $('dryStoneDamage'), overgrowth: $('dryStoneOvergrowth'), seed: $('dryStoneSeed') };
    let pendingWallId = null, wallRequestId = 0, wallSignature = '', wallScope = null, wallArea = null, wallWorker = null, wallTimer = null,
        wallMesh = null, wallGateModels = null, wallTexture = null, weedTexture = null, wallWeeds = null, mossTexture = null, wallMoss = null, wallStatus = '', wallReady = false, wallFitTerrain = null, wallFitWater = null, wallFitChasm = null;
    function stopWallWorker() {
        clearTimeout(wallTimer);
        wallTimer = null;
        wallWorker?.terminate();
        wallWorker = null;
    }
    function clearDryStone() {
        wallRequestId++;
        stopWallWorker();
        wallArea = wallScope = wallMesh = null;
        wallSignature = wallStatus = '';
        wallFitTerrain=wallFitWater=wallFitChasm=null;
        wallReady = false;
    }
    function removeWallGateModels() {
        wallGateModels?.removeFromParent();
        wallGateModels = null;
    }
    function removeWallMesh() {
        removeWallGateModels();
        if(wallMoss){
            wallMoss.removeFromParent(); wallMoss.geometry.dispose(); wallMoss.material.dispose(); wallMoss=null;
        }
        if (wallWeeds) {
            wallWeeds.removeFromParent();
            wallWeeds.geometry.dispose();
            wallWeeds.material.dispose();
            wallWeeds = null;
        }
        if (!wallMesh) return;
        wallMesh.removeFromParent();
        wallMesh.geometry.dispose();
        wallMesh.material.dispose();
        wallMesh = null; wallIncludesStub = false;
    }
    function dryStoneTexture() {
        if (!wallTexture) {
            const url = new URL('../vendor/dry-stone-e04/finux-fieldstone-faces-v3.webp', import.meta.url);
            wallTexture = new THREE.TextureLoader().load(url.href);
            wallTexture.colorSpace = THREE.SRGBColorSpace;
            wallTexture.minFilter = wallTexture.magFilter = THREE.LinearFilter;
            wallTexture.generateMipmaps = false;
        }
        return wallTexture;
    }
    function addDryStoneWeeds(weeds, req, a) {
        const {position,uv,tint}=dryStoneWeedCards(weeds);
        if (!position.length) return;
        for(let i=0;i<position.length;i+=3){
            const [x,y,z]=position.slice(i,i+3);
            position[i]=req.origin[0]+x;position[i+1]=z;position[i+2]=a.sizeY-req.origin[1]-y;
        }
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
        geometry.setAttribute('color',new THREE.Float32BufferAttribute(tint,3));
        if(!weedTexture){
            weedTexture=new THREE.TextureLoader().load(new URL('../vendor/dry-stone-e04/field-edge-weeds.svg',import.meta.url).href);
            weedTexture.colorSpace=THREE.SRGBColorSpace;
        }
        wallWeeds=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
            map:weedTexture,alphaTest:.50,side:THREE.DoubleSide,vertexColors:true
        }));
        view.scene.add(wallWeeds);
    }
    function addDryStoneMoss(surface,req,a) {
        const {position,uv,tint}=surface;
        if(!position.length)return;
        for(let i=0;i<position.length;i+=3){
            const x=position[i],y=position[i+1],z=position[i+2];
            position[i]=req.origin[0]+x;position[i+1]=z;position[i+2]=a.sizeY-req.origin[1]-y;
        }
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
        geometry.setAttribute('mossBoundary', new THREE.Float32BufferAttribute(surface.boundary,3));
        geometry.setAttribute('color',new THREE.Float32BufferAttribute(tint,3));
        if(!mossTexture){
            mossTexture=new THREE.TextureLoader().load(new URL('../vendor/dry-stone-e04/moss001-velvet.png',import.meta.url).href);
            mossTexture.colorSpace=THREE.SRGBColorSpace;
            mossTexture.wrapS=mossTexture.wrapT=THREE.ClampToEdgeWrapping;
        }
        wallMoss=new THREE.Mesh(geometry,softenMossBoundaries(new THREE.MeshBasicMaterial({map:mossTexture,alphaTest:.44,vertexColors:true,side:THREE.DoubleSide})));
        view.scene.add(wallMoss);
    }
    const fitSamplesMatch=(snapshot,actual)=>snapshot?.length===actual?.length&&(!snapshot||snapshot.every((v,i)=>Object.is(v,actual[i])));
    const fitEnvironmentMatches=a=>fitSamplesMatch(wallFitTerrain,a.heights)&&fitSamplesMatch(wallFitWater,a.waterLevel)&&fitSamplesMatch(wallFitChasm,a.chasm);
    function retainSavedWall() {
        if (wallIncludesStub) return;
        const a = sheet();
        if (!id || !wallMesh || !wallReady || wallScope !== id || wallArea !== a ||
            wallSignature !== draftSignature() || wallSignature !== loadedDraft ||
            !fitEnvironmentMatches(a) || savedRecord(id)?.version !== base) return;
        ctx.adoptSavedWall?.(a,id,base,()=>{
            const group = new THREE.Group();
            for (const part of [wallMesh,wallWeeds,wallMoss]) {
                if (!part) continue;
                const material = part.material.clone();
                group.add(new THREE.Mesh(part.geometry.clone(),part===wallMoss?softenMossBoundaries(material):material));
            }
            return group;
        });
    }
    function fitDryStone(a, gateDrop = null) {
        if (!dryStoneProfile()) return;
        const status = $('dryStoneStatus');
        if (drag) {
            // A result for an earlier guide must not be lost while its
            // signature remains marked in flight. Cancel once at gesture
            // start and request the final draft only after release.
            if (wallWorker) {
                ++wallRequestId;
                stopWallWorker();
                wallSignature = '';
                wallReady = false;
            }
            status.textContent = drag.part === 'dry-stone-gate' && drag.error
                ? drag.error + ' Release to restore the previous position.'
                : 'Release to check the new fit.';
            return;
        }
        if (roundedBreakError || (loopBreakDraft && splitEndsCoincident())) {
            ++wallRequestId; stopWallWorker(); wallSignature = ''; wallReady = false;
            status.textContent = roundedBreakError || 'Drag the cyan join left or right along the original wall to separate its ends.';
            return;
        }
        if (anchors.length < minimum()) {
            ++wallRequestId;
            stopWallWorker();
            wallSignature = '';
            const required = minimum();
            status.textContent = anchors.length + ' of ' + required + ' points placed. ' +
                (anchors.length ? 'Click ' + (required - anchors.length === 1 ? 'one more point' : (required - anchors.length) + ' more points') + ' to fit the wall.'
                    : 'Click the start and end of the wall.') + (wallMesh ? ' The previous preview is still shown.' : '');
            wallReady = false;
            return;
        }
        const scope = id ?? (draftId ??= crypto.randomUUID());
        if (wallScope !== scope || wallArea !== a) {
            removeWallMesh();
            clearDryStone();
            wallScope = scope;
            wallArea = a;
        }
        const signature = draftSignature();
        if(wallFitTerrain && !fitEnvironmentMatches(a)){
            wallSignature='';wallReady=false;stopWallWorker();removeWallMesh();
        }
        if (signature === wallSignature) {
            status.textContent = wallStatus;
            return;
        }
        wallSignature = signature;
        wallFitTerrain=a.heights.slice();wallFitWater=a.waterLevel?.slice();wallFitChasm=a.chasm?.slice();
        wallReady = false;
        wallStatus = status.textContent = 'Checking terrain and fitting rigid stones…';
        const thisRequest = ++wallRequestId;
        stopWallWorker();
        // A failed fit from a completed marker drag must not leave a new
        // station behind. Only restore this exact draft, never a later edit.
        const rejectGateDrop = message => {
            if (gateDrop?.part !== 'dry-stone-gate' || !gateDrop.moved || drag || pending ||
                a !== sheet() || thisRequest !== wallRequestId || signature !== draftSignature() ||
                JSON.stringify(attachedWallFeatures(gateDrop.before.design.profile.dryStone)) === JSON.stringify(attachedWallFeatures(dryStoneProfile()))) return false;
            design.profile.dryStone = gateDrop.before.design.profile.dryStone;
            placementMessage(message + ' Gate position unchanged; previous gate settings restored.', 'blocked');
            return true;
        };
        try {
            let req = dryStoneRequest(a, anchors, closed(), dryStoneProfile(), scope, SPACING, shapeKind,{compactTaper:!!savedRecord(id)?.junctionStubOf});
            const stubId=loopBreakDraft?.stubId;
            if(stubId){
                const stub=junctionDraftStub(true);
                req=appendDryStonePreviewStub(a,req,stub,SPACING);
            }
            if (!stubId && gateDrop?.part==='t-stub-direction' && gateDrop.moved)
                validateDryStoneStubDirection(a,anchors,id,savedRecord(id).junctionStubOf);
            const worker = wallWorker = new Worker(new URL('./dry-stone-worker.js', import.meta.url));
            // Always retire the active worker, even if the draft changed.
            // Otherwise a discarded result can leave wallSignature claiming
            // a fit is pending forever, including after a cancelled gesture.
            const finish = () => {
                if (worker !== wallWorker || thisRequest !== wallRequestId) return false;
                stopWallWorker();
                if (a === sheet() && signature === draftSignature() && !drag && fitEnvironmentMatches(a)) return true;
                wallReady = false;
                wallSignature = '';
                if (dryStoneProfile()) redraw();
                else refreshDelete();
                return false;
            };
            const accept = (result, failure) => {
                if (!finish()) return;
                if (result?.status === 'preview-ready' && result.vertices) {
                    const vertices = result.vertices, positions = new Float32Array(vertices.length * 3 / 10);
                    for (let i=0,j=0;i<vertices.length;i+=10,j+=3) {
                        positions[j] = req.origin[0]+vertices[i];
                        positions[j+1] = vertices[i+2];
                        positions[j+2] = a.sizeY-req.origin[1]-vertices[i+1];
                    }
                    const geometry = new THREE.BufferGeometry();
                    geometry.setAttribute('position', new THREE.BufferAttribute(positions,3));
                    const surface = dryStoneUV(vertices, result.instances);
                    const weeds = applyDryStoneWeather({vertices,instances:result.instances,ground:result.ground,tint:surface.tint,appearance:req.appearance,overgrowth:req.overgrowth,seed:req.spec.seed,terrainAt:(x,y)=>samplePreviewTerrain(req.terrain,x+req.origin[0],y+req.origin[1])});
                    geometry.setAttribute('uv', new THREE.BufferAttribute(surface.uv,2));
                    geometry.setAttribute('color', new THREE.BufferAttribute(surface.tint,3));
                    const material = new THREE.MeshBasicMaterial({ map: dryStoneTexture(), vertexColors: true, side: THREE.DoubleSide });
                    removeWallMesh();
                    wallMesh = new THREE.Mesh(geometry,material);
                    wallIncludesStub=!!stubId;
                    if (stubId) removeStubDraftMesh();
                    view.scene.add(wallMesh);
                    addDryStoneWeeds(weeds,req,a);
                    ctx.selectSavedWall?.(id,!!id);
                    addDryStoneMoss(buildDryStoneMoss({vertices,instances:result.instances,ground:result.ground,appearance:req.appearance,seed:req.spec.seed}),req,a);
                    const p=dryStoneProfile();
                    const restriction=dryStoneNativeRestriction({...savedRecord(id),anchors,closed:closed(),shapePreset:shapeKind,profile:{dryStone:p}},a);
                    const relief = req.featureRelief ?? 0;
                    wallStatus = `Fit ready · ${result.metrics.lengthM.toFixed(2)} m · ${result.metrics.units} pieces` +
                        (result.metrics.terrainFollow ? ' · Follows ground. Check joints at abrupt grade changes.' : '') +
                        (relief > .001 ? ` · Rigid feature spans ${Math.round(relief*100)} cm of grade variation; inspect its footing.` : '') +
                        (p.deterioration||p.overgrowth ? ' · Weathering/overgrowth cannot be exported yet.' : restriction ? ' · '+restriction : ' · Native masonry export requires a compatible engine.');
                    const reportReady = () => {
                        wallReady = true;
                        if (stubId)
                            ctx.notifyPlacement?.('T-junction fit is ready. Click Apply to save the cut and the branch.', 'ready', 4500);
                        else if (gateDrop?.moved && draftSignature() !== loadedDraft)
                            ctx.notifyPlacement?.('Preview placed. Click Apply to save the change.' +
                                (restriction ? ' ' + restriction : ''), 'ready');
                        retainSavedWall();
                    };
                    if (hasWallFeatures(p) && signature !== loadedDraft) {
                        status.textContent = 'Loading fitted wall features…';
                        const fittedStatus = wallStatus;
                        wallStatus = status.textContent;
                        const plan = dryStoneFeaturePlacement(a,{anchors,closed:closed(),shapePreset:shapeKind,profile:{dryStone:p}});
                        const current = () => thisRequest === wallRequestId && a === sheet() && signature === draftSignature();
                        buildWallDraftModels(view.models, a, plan.features).then(models => {
                            if (!current()) return;
                            removeWallGateModels();
                            wallGateModels = models;
                            view.scene.add(models);
                            wallStatus = status.textContent = fittedStatus;
                            reportReady();
                            refreshDelete();
                        }, err => {
                            if (!current()) return;
                            wallStatus = status.textContent = err.message;
                            placementMessage(err.message, 'blocked');
                            refreshDelete();
                        });
                    } else reportReady();
                } else {
                    const message = result?.findings?.[0]?.message ?? failure ?? 'The wall could not fit.';
                    if (rejectGateDrop(message)) { redraw(); return; }
                    wallStatus = message + (wallMesh ? ' Previous valid preview retained.' : '');
                }
                status.textContent = wallStatus;
                refreshDelete();
            };
            const loseWorker = message => {
                if (!finish()) return;
                wallReady = false;
                if (rejectGateDrop(message)) { redraw(); return; }
                wallStatus = status.textContent = message + (wallMesh ? ' Previous valid preview retained.' : '');
                refreshDelete();
            };
            worker.onmessage = ({data}) => {
                if (worker !== wallWorker || thisRequest !== wallRequestId) return;
                if (data?.requestId !== thisRequest) {
                    loseWorker('The dry-stone preview worker returned an unexpected request.');
                    return;
                }
                try { accept(data); }
                catch (err) {
                    if (thisRequest !== wallRequestId || a !== sheet() || signature !== draftSignature()) return;
                    wallReady = false;
                    const message = 'Could not render the wall preview: ' + err.message;
                    if (rejectGateDrop(message)) { redraw(); return; }
                    wallStatus = status.textContent = message;
                    refreshDelete();
                }
            };
            worker.onerror = () => loseWorker('Could not start the dry-stone preview worker.');
            worker.onmessageerror = () => loseWorker('The dry-stone preview worker returned unreadable data.');
            // Match native export's existing finite worker budget. A hung
            // or silently lost worker must never hold Apply indefinitely.
            wallTimer = setTimeout(() => loseWorker('Dry-stone preview fitting timed out.'), 90000);
            worker.postMessage({requestId:thisRequest,...req});
        } catch (error) {
            stopWallWorker();
            if (rejectGateDrop(error.message)) { redraw(); return; }
            else wallStatus = status.textContent = error.message + (wallMesh ? ' Previous valid preview retained.' : '');
        }
        refreshDelete();
    }
    for (const [key,input] of Object.entries(wallInputs)) input.onchange = () => {
        if (!dryStoneProfile()) return;
        try {
            design.profile.dryStone = dryStoneSettings({ ...dryStoneProfile(), ...(key==='deterioration'&&{degradationModel:'weather-first'}), [key]: key === 'copingStyle' ? input.value : Number(input.value) });
            if (!id && !anchors.length) defaults.set({ ...defaults.get(), shape: shapeKind, profile: dryStoneProfile() });
        } catch (error) {
            input.value = String(dryStoneProfile()[key]);
            say(error.message);
        }
        redraw();
    };
    let lastCornerRadius = DRY_STONE_CORNER_RADIUS;
    $('dryStoneRounded').onchange = () => {
        if (!dryStoneProfile()) return;
        wallInputs.cornerRadius.value = $('dryStoneRounded').checked ? lastCornerRadius : 0;
        wallInputs.cornerRadius.onchange();
    };
    const wallGate=$('dryStoneAttachedGate'), wallStation=$('dryStoneAttachedStation'), wallFeatureList=$('dryStoneAttachedFeatures');
    let selectedWallFeatureId = '', armedWallFeatureId = '', featureListSignature = '';
    const currentWallFeatures = () => attachedWallFeatures(dryStoneProfile());
    const currentWallFeature = () => currentWallFeatures().find(f=>f.id===selectedWallFeatureId) ?? currentWallFeatures()[0];
    function replaceWallFeature(profile, featureId, choice, fraction){
        const features=attachedWallFeatures(profile);
        const next=features.filter(f=>f.id!==featureId);
        if(choice){
            const feature={id:featureId,choice,fraction};
            const i=features.findIndex(f=>f.id===featureId);
            if(features[i]?.flipSwing && canFlipSwing(choice))feature.flipSwing=true;
            if(i<0)next.push(feature);else next.splice(i,0,feature);
        }
        return dryStoneSettings(withWallFeatures(profile,next));
    }
    function validateFeatureProfile(profile){
        if(hasWallFeatures(profile))dryStoneFeaturePlacement(sheet(),{anchors,closed:closed(),shapePreset:shapeKind,profile:{dryStone:profile}});
        return profile;
    }
    function selectWallFeature(featureId){ selectedWallFeatureId=featureId; stationDraft=false; redraw(); }
    wallFeatureList.onchange=()=>selectWallFeature(wallFeatureList.value);
    let stationDraft = false;
    function stationReadout() {
        const percent = Number(Number(wallStation.value).toFixed(2));
        $('dryStoneAttachedStationOut').textContent = percent + '%';
        wallStation.setAttribute('aria-valuetext', percent + '% along wall');
    }
    function placementMessage(message, state) {
        if (ctx.notifyPlacement) ctx.notifyPlacement(message, state);
        else say(message);
    }
    function cancelWallFeature() {
        if (!armedWallFeature) return false;
        armedWallFeature = '';
        armedWallFeatureId = '';
        stubMirrored=false;stubHover=null;stubApproach=null;
        ctx.notifyPlacement?.();
        clearGhost();
        if (canvas.style) canvas.style.cursor = '';
        refreshDelete();
        return true;
    }
    const separableWallLoop = () => !!savedRecord(id) && canBreakDryStoneLoop(gateDraft());
    const splitEndsCoincident = () => loopBreakDraft && !loopBreakDraft.spline && anchors.length>1 &&
        Math.hypot(anchors[0].x-anchors.at(-1).x,anchors[0].y-anchors.at(-1).y)<.04;
    function wallFittingBlock(choice) {
        if (!dryStoneProfile() || anchors.length < minimum()) return 'Draw or select a dry-stone wall first.';
        if (pending || drag || auto.awaiting || roundedBreak) return 'Finish the current wall edit first.';
        if (ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return 'The selected wall is not editable.';
        if (splitEndsCoincident()) return 'Move either new end before placing another fitting.';
        if (choice === wallBreakChoice && !savedRecord(id)?.profile?.dryStone) return 'Save the wall before attaching a T-junction.';
        if (choice === wallBreakChoice && draftSignature() !== loadedDraft) return 'Apply the current wall changes before attaching a T.';
        if (isEndFitting(choice) && closed()) return 'This fitting needs a free endpoint on an open wall.';
        if (isCorner(choice) && anchors.length>=limit()) return 'This wall has reached its anchor limit.';
        return '';
    }
    function armLoopBreak() {
        if (armedWallFeature===wallBreakChoice) return cancelWallFeature();
        endInsertion();
        moving=false;
        armedWallFeature=wallBreakChoice;armedWallFeatureId='';
        stubMirrored=false;stubHover=null;stubApproach=null;
        canvas.tabIndex=-1;canvas.focus({preventScroll:true});
        showWallShapeBox(true);
        if(canvas.style)canvas.style.cursor='crosshair';
        refreshDelete();
        placementMessage('Approach the wall spline from the side you want. Space flips the stub; Escape cancels.');
        return true;
    }
    function armWallFeature(choice) {
        const taper = choice === taperChoice, endFitting=isEndFitting(choice);
        if (isWallFitting(choice)) {
            const reason = wallFittingBlock(choice);
            if (reason) {
                placementMessage(reason, 'blocked');
                return false;
            }
            if (choice === wallBreakChoice) return armLoopBreak();
        }
        if (!dryStoneProfile() || (!endFitting && !dryStoneGateChoices.some(([key]) => key === choice)) || pending || drag || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return false;
        if (anchors.length < minimum() || (taper&&closed())) { say(taper?'Draw an open wall guide before placing a terminal feature.':'Draw the wall guide before placing an attached gate.'); return false; }
        try { dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius); } catch (error) { placementMessage(error.message, 'blocked'); return false; }
        if (armedWallFeature === choice) return cancelWallFeature();
        endInsertion();
        moving = false;
        armedWallFeature = choice;
        armedWallFeatureId=(taper||currentWallFeatures().length||hasWallFeatures(savedRecord(id)?.profile?.dryStone)) ? crypto.randomUUID().replaceAll('-','').slice(0,16) : 'legacy';
        if (endFitting) {
            stubMirrored=false;stubHover=null;
            canvas.tabIndex=-1;canvas.focus({preventScroll:true});
            showWallShapeBox(true);
        }
        else $('wallFeaturesBox').open = true;
        if (canvas.style) canvas.style.cursor = 'crosshair';
        refreshDelete();
        placementMessage(isCorner(choice)?'Pick a free endpoint. Approach from the side you want; Space flips the corner.':
            endFitting?'Click a free endpoint. Escape cancels placement.':
            `Click the wall to place ${wallAccessory(choice).label}. Escape cancels placement.`);
        return true;
    }
    function featureCandidate(e, p) {
        if (!p || !armedWallFeature || anchors.length<minimum()) throw new Error('Click near the wall guide.');
        if(isEndFitting(armedWallFeature)){
            const mouse=new THREE.Vector2(e.clientX,e.clientY), rect=canvas.getBoundingClientRect();
            const candidates=[['start',anchors[0]],['end',anchors.at(-1)]].map(([end,point])=>({end,point,d:screen(point,rect).distanceTo(mouse)})).sort((a,b)=>a.d-b.d);
            const {end,point,d}=candidates[0];
            if(d>12||splitEndsCoincident())throw new Error('Choose one resolved open wall endpoint.');
            const junctionStubOf=savedRecord(id)?.junctionStubOf;
            if(junctionStubOf && end==='start')throw new Error('The T branch stays joined at this end. Pick its free tip.');
            if(isCorner(armedWallFeature)){
                const corner=planDryStoneCorner({anchors,closed:closed(),shapePreset:shapeKind,profile:design.profile,junctionStubOf},
                    end,WALL_CORNER_ANGLES[armedWallFeature],p,stubMirrored);
                try{validateDryStoneStubDirection(sheet(),[corner.tip,corner.next],id);}
                catch{throw new Error('Leave room for the corner leg inside the map, clear of other walls.');}
                if(hasWallFeatures(corner.dryStone))dryStoneFeaturePlacement(sheet(),{anchors:corner.anchors,closed:false,shapePreset:corner.shapePreset,profile:{dryStone:corner.dryStone}});
                return {corner,projected:point,stub:{anchors:[corner.tip,corner.next]}};
            }
            const choice=armedWallFeature;
            const profile=setDryStoneTermination(dryStoneProfile(),end,armedWallFeatureId,choice);
            planDryStoneTapers(anchors,closed(),shapeKind,profile,{compact:!!junctionStubOf});
            return {profile,projected:point,termination:true,choice};
        }
        const guide=dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius),{fraction,point:projected}=guide.project(p);
        // Use arc length and the same sampled guide as the masonry fitter.
        const withinScreenSnap=screen(projected, canvas.getBoundingClientRect())
            .distanceTo(new THREE.Vector2(e.clientX, e.clientY)) <= 12;
        if (armedWallFeature===wallBreakChoice) {
            if (!withinScreenSnap) throw new Error('Click near the wall guide where the feature fits.');
            // Preserve the earlier automatic loop cut on its supported straight
            // rectangle legs. Other stations use a non-cutting spline joint.
            let split;
            if(separableWallLoop())try{split=prepareDryStoneTJoin(previewDryStoneLoopBreak(gateDraft(),p));}catch{}
            if(split){
                const stub=planDryStoneTStub(sheet(),savedRecord(id),split,split.anchors,'draft',false);
                const [root,tip]=stub.anchors;
                const side=dryStoneStubApproachSide(root,tip,p,stubApproach?.leg===split.sourceLeg ? stubApproach.side : 1);
                stubApproach={leg:split.sourceLeg,side};
                const sign=stubMirrored ? -side : side;
                const stubBearing=Math.atan2((tip.y-root.y)*sign,(tip.x-root.x)*sign);
                return {split,projected:root,stub:sign<0?planDryStoneTStub(sheet(),savedRecord(id),split,split.anchors,'draft',false,stubBearing):stub,stubBearing};
            }
            const host=savedRecord(id), seat=splineJunctionSeat(host,fraction);
            const normalTip=dryStoneStubTip(seat.root,2.4,seat.normalBearing);
            const side=dryStoneStubApproachSide(seat.root,normalTip,p,stubApproach?.side??1);
            stubApproach={side};
            const sign=stubMirrored?-side:side, dx=normalTip.x-seat.root.x,dy=normalTip.y-seat.root.y;
            const stubBearing=Math.atan2(dy*sign,dx*sign);
            const stub=planDryStoneSplineJunction(sheet(),host,fraction,'draft',{bearing:stubBearing,checkNearby:false});
            return {splineJunction:{fraction},projected:seat.root,stub,stubBearing};
        }
        if (!withinScreenSnap || (!closed()&&(fraction<=0||fraction>=1)))
            throw new Error('Click near the wall guide where the feature fits.');
        const profile=validateFeatureProfile(replaceWallFeature(dryStoneProfile(),armedWallFeatureId,armedWallFeature,fraction));
        return { profile, projected };
    }
    function updateWallFeatureProfile(profile, featureId) {
        const before = capturePalisadeGesture(true);
        const gateDrop = { part: 'dry-stone-gate', moved: true, before, startFraction: currentWallFeature()?.fraction };
        design.profile.dryStone = profile;
        selectedWallFeatureId=featureId;
        redraw(gateDrop);
    }
    function setWallGate(choice, fraction) {
        const featureId=currentWallFeature()?.id??'legacy';
        updateWallFeatureProfile(validateFeatureProfile(replaceWallFeature(dryStoneProfile(),featureId,choice,fraction)),featureId);
    }
    wallGate.replaceChildren(el('option',{value:'',textContent:'None'}),
        ...dryStoneGateChoices.map(([choice,label])=>el('option',{value:choice,textContent:label})));
    const updateWallGate=(event)=>{
        stationDraft = false;
        if(!dryStoneProfile()||pending||drag||ctx.readOnly?.()||layerBlocked()||(ctx.connected&&!ctx.connected()))return;
        try { setWallGate(wallGate.value, event?.target === wallGate && currentWallFeature() ? currentWallFeature().fraction : wallStation.valueAsNumber/100); }
        catch(error){
            say(error.message);
            redraw();
        }
    };
    wallGate.onchange=wallStation.onchange=updateWallGate;
    const swing=$('dryStoneFlipSwing');
    swing.onchange=()=>{
        const active=currentWallFeature();
        if(!canFlipSwing(active?.choice)||swing.disabled||pending||drag||ctx.readOnly?.()||layerBlocked()||(ctx.connected&&!ctx.connected()))return;
        try {
            const next=currentWallFeatures().map(f=>f.id===active.id?{...f,flipSwing:swing.checked}:f);
            updateWallFeatureProfile(validateFeatureProfile(withWallFeatures(dryStoneProfile(),next)),active.id);
        } catch(error){say(error.message);redraw();}
    };
    wallStation.oninput = () => { stationDraft = true; stationReadout(); };
    wallStation.onblur = () => { stationDraft = false; refreshDelete(); };
    $('dryStoneShapeCancel').onclick = $('dryStoneFeatureCancel').onclick = cancelWallFeature;
    $('dryStoneFeatureRemove').onclick = () => {
        if (!currentWallFeature() || pending || drag || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) return;
        cancelWallFeature();
        setWallGate('', 0);
    };
    wallInputs.deterioration.oninput = () => {
        $('dryStoneWeatherNumber').textContent = wallInputs.deterioration.value + '%';
    };
    wallInputs.overgrowth.oninput = () => {
        $('dryStoneOvergrowthNumber').textContent = wallInputs.overgrowth.value + '%';
    };
    // Precision reverses each existing construction parameter. Keep save
    // formats, fittings and age effects separate from this UI.
    let precisionDraft, precisionMount;
    const precisionKind = () => dryStoneProfile() ? 'wall' : stoneBarrier() ? 'stone' :
        monolithMode() && monolithTemplate.value ? 'megalith' : woodenDesign() ? 'wood' : null;
    const precisionMax = kind => kind === 'stone' ? 12 : 100;
    const constructionVariation = kind => kind === 'wall' ? dryStoneProfile().sloppyBuilding
        : kind === 'stone' ? monolithSpacingVariance
        : kind === 'megalith' ? monolithTemplateImperfection : design.profile.palisade.imperfection ?? 0;
    function showPrecisionValue(kind, value) {
        const max = precisionMax(kind);
        const percent = Number((100 * value / max).toFixed(1));
        const variation = max - value;
        const target = Number((variation * (kind === 'wood' ? PALISADE_IMPERFECTION_INCHES / 100 : 1)).toFixed(2));
        const description = kind === 'wall' || kind === 'megalith' ? '' : ' · ' + (target ? 'up to ' + target + ' in spacing variation' : 'no spacing variation');
        $('barrierPrecisionValue').textContent = percent + '%';
        precisionInput.setAttribute('aria-valuetext', (value === 0 ? 'Rough, ' : value === max ? 'Precise, ' : '') + percent + '% precision' + description);
    }
    const precisionLocked = () => !!pending || !!drag || ctx.readOnly?.() || layerBlocked() || (!!ctx.connected && !ctx.connected());
    function refreshPrecision() {
        const kind = precisionKind();
        const field = $('barrierPrecisionField'), hint = $('barrierPrecisionHint');
        field.hidden = !palisadeDesign();
        if (field.hidden) return;
        const mount = $(monolithMode() || kind === 'stone' ? 'stonePrecisionSlot' : kind ? kind + 'PrecisionSlot'
            : cedarDesign() ? 'cedarPrecisionSlot' : 'modularPrecisionSlot');
        if (mount !== precisionMount) {
            mount.append(field);
            precisionMount = mount;
        }
        const fixed = modularProfile()?.style;
        hint.textContent = kind === 'wall' ? 'Changes how neatly the stones fit. Degradation and Overgrowth are separate.'
            : kind === 'wood' ? 'Varies spacing between the stakes only, limited by clearance.'
            : kind === 'stone' ? 'Varies spacing between the stones only, limited by clearance.'
            : kind === 'megalith' ? 'Varies the position and heading of non-landmark stones. Degradation is separate.'
            : monolithMode() ? 'Not available: a custom Megalith uses its exact authored layout.'
            : cedarDesign() ? 'Not available: Cedar rails and gates use fixed sockets.'
            : fixed?.startsWith('wattle') ? 'Not available: Wattle bays share fixed upright joints.'
            : fixed === 'tied' ? 'Not available: Tied Picket bays share fitted lashings.'
            : fixed === 'crib' ? 'Not available: Crib-log bays use measured connectors.'
            : 'Not available: this stock has no qualified construction variation.';
        if (kind) hint.textContent = 'Rough → Precise, left to right. ' + hint.textContent;
        precisionInput.disabled = !kind || precisionLocked();
        if (!kind) {
            precisionDraft = undefined;
            $('barrierPrecisionValue').textContent = '—';
            precisionInput.setAttribute('aria-valuetext', 'Unavailable');
            return;
        }
        const max = precisionMax(kind), value = max - constructionVariation(kind);
        // Read fractional legacy walls without quantizing their saved setting.
        precisionInput.max = String(max);
        precisionInput.step = Number.isInteger(value) ? '1' : 'any';
        if (precisionInput.disabled || precisionDraft?.kind !== kind) precisionDraft = undefined;
        precisionInput.value = String(precisionDraft?.value ?? value);
        showPrecisionValue(kind, Number(precisionInput.value));
    }
    precisionInput.oninput = () => {
        const kind = precisionKind();
        if (!kind || precisionInput.disabled) return;
        precisionDraft = { kind, value: Number(precisionInput.value) };
        showPrecisionValue(kind, precisionDraft.value);
    };
    precisionInput.onchange = () => {
        const kind = precisionKind(), value = Number(precisionInput.value);
        precisionDraft = undefined;
        if (!kind || precisionInput.disabled || precisionLocked() || !Number.isFinite(value) ||
            value < 0 || value > precisionMax(kind) || (kind !== 'wall' && !Number.isInteger(value))) return refreshPrecision();
        if (kind === 'wood') {
            changeWoodSetting(precisionInput);
            refreshPrecision();
        } else if (kind === 'stone' || kind === 'megalith') {
            if (kind === 'stone') monolithSpacingVariance = 12 - value;
            else monolithTemplateImperfection = 100 - value;
            saveMonolithSetting();
        } else {
            design.profile.dryStone = dryStoneSettings({ ...dryStoneProfile(), sloppyBuilding: 100 - value });
            redraw();
        }
    };
    function refreshDelete() {
        const phase = !dryStoneProfile() ? '' : anchors.length >= minimum() ? 'edit' : 'start';
        if (phase !== wallShapePhase) {
            wallShapePhase = phase;
            if (phase) showWallShapeBox(phase === 'edit');
        }
        refreshCount();
        refreshCull();
        if (zigzagToggle) {
            $('angularFenceFields').hidden = dryStoneProfile() ? !zigzag() : !zigzagAvailable() || closed();
            $('angularFenceToggleLabel').hidden = !!dryStoneProfile();
            zigzagToggle.checked = zigzag();
            zigzagToggle.disabled = !!legacyCedarGuide || !zigzagAvailable() || closed() || constructionLocked() || !!constructionPreview();
            $('angularFenceTurnField').hidden = !zigzag();
            zigzagTurn.disabled = !!legacyCedarGuide || !zigzag() || constructionLocked() || !!constructionPreview();
            if (zigzagLead) {
                const firstLeg = anchors.length >= 2 ? Math.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y) : 0;
                const leadField = $('angularFenceLeadField');
                leadField.hidden = !zigzag();
                const label = leadField.firstChild;
                const lengthCaption = cedarAngular() ? 'Stock rail length (m) ' : 'Lead-in length (m) ';
                if (label?.nodeType === 3 && label.data !== lengthCaption) label.data = lengthCaption;
                zigzagLead.disabled = !zigzag() || rigidAngular() || constructionLocked() || !!constructionPreview();
                if (zigzagLead !== document.activeElement) zigzagLead.value = cedarAngular() ? CEDAR_RAIL_LENGTH.toFixed(3) : firstLeg > 0 && zigzag()
                    ? (Math.round(firstLeg * 1000) / 1000) : requestedAngularLead ?? '';
                $('angularFenceLeadHint').textContent = cedarAngular() ? 'Each rail is fixed at 72 inches; the ground projection shortens on slopes.' : rigidAngular() ? 'Lead-in length is fixed by the stock.' : 'Distance along the run before the first bend.';
            }
        }
        const blocked = insertionBlock();
        if (blocked && inserting) endInsertion();
        addNode.hidden = removeNode.hidden = !!modularProfile() && !splineWattle();
        if (extendFence) {
            extendFence.hidden = !palisadeDesign() || closed() || !id;
            const reason = extensionBlock();
            extendFence.disabled = !!reason;
            extendFence.title = reason;
            extendFence.textContent = extendFrom === null ? 'Extend from endpoint' : 'Cancel extension';
            extendFence.setAttribute('aria-pressed', String(extendFrom !== null));
        }
        addNode.disabled = !!blocked;
        addNode.title = blocked || `Click the boundary where you want a new node (${bindings.label('curve.add')})`;
        addNode.textContent = inserting ? 'Cancel insertion' : 'Add node';
        addNode.classList.toggle('active', inserting);
        addNode.setAttribute?.('aria-pressed', String(inserting));
        $('paintCurveInsertHint').hidden = !inserting;
        removeNode.disabled =
            !!legacyCedarGuide || !!constructionPreview() || !!pending ||
            inserting ||
            generated() ||
            anchors.length <= minimum() ||
            selected < 0 ||
            !!ctx.readOnly?.() ||
            layerBlocked() ||
            (!!ctx.connected && !ctx.connected());
        kind.value = shapeKind;
        $('angularFenceLabel').textContent = cedarDesign() ? 'Angular placement' : 'Angular curve';
        const straightOption = Array.from(kind.options ?? []).find(option => option.value === 'road');
        if (straightOption) straightOption.textContent = modularProfile()
            ? modularKit().turn ? 'Articulated arc' : 'Straight (whole bays)' : 'Open spline';
        if (placeableStyle) {
            if (id) placeableStyle.value = monolithMode() ? 'stone' : 'wood';
            $('placeableDrawStyleField').hidden = !!id || placeableDraw(drawMode());
            placeableStyle.disabled = !!id || !!pending || !!drag;
            const construction = constructionType();
            $('paintCurveKindText').textContent = construction || anchors.length >= minimum() || id || monolithMode() ? 'Shape' : palisadeDesign() ? 'Template' : 'New curve';
            woodControls.hidden = !construction;
            woodControls.disabled = !woodenDesign();
            const materialLocked = !construction || constructionLocked();
            const replacementBlock = id && construction ? palisadeReplacementBlock(savedRecord(id)) : '';
            $('palisadeConstructionField').hidden = !construction;
            for (const [type, option] of constructionButtons) if (option) {
                const selected = type === construction;
                option.disabled = materialLocked || (!selected && !!replacementBlock);
                option.classList.toggle('active', selected);
                option.setAttribute('aria-pressed', String(selected));
            }
            const explanation = {
                wood: 'Individual stakes. Adjust spacing, lean and berm below.',
                tied: 'Fixed 3.30 m bays. Individual stake settings and wooden gates do not apply.',
                stone: 'Individual stones. Use the stone spacing and variation controls. Wooden stake settings and gates do not apply.',
                crib: 'Fixed crib-log bays. Individual stake settings and wooden gates do not apply.',
            };
            constructionHint.textContent = (explanation[construction] ?? '') +
                (replacementBlock ? ' ' + replacementBlock
                    : constructionPreview() ? ' Apply replaces the generated pieces and keeps the saved outline.'
                    : manualBarrierApply ? ' Changes are a preview until Apply.' : '');
            const catwalkInput = $('modularCatwalk');
            $('modularCatwalkField').hidden = !sharedConstruction();
            catwalkInput.checked = !!modularProfile()?.catwalk;
            const bentOutline = shapeKind !== 'road' && (!!id || anchors.length > 0);
            catwalkInput.disabled = !!constructionPreview() || !tiedConstruction() || !!pending || !!drag || shapeKind !== 'road' || !!ctx.readOnly?.();
            catwalkInput.title = !tiedConstruction() ? 'The catwalk uses Tied Picket stock.' :
                shapeKind !== 'road' ? 'The catwalk requires a straight run.' : '';
            refreshPrecision();
            $('dryStoneControls').hidden = $('dryStoneStatus').hidden = !dryStoneProfile();
            if (shapeInWall !== !!dryStoneProfile()) {
                shapeInWall = !!dryStoneProfile();
                $(shapeInWall ? 'wallShapeSlot' : 'curveShapeHome').append($('paintCurveKindLabel'));
                $(shapeInWall ? 'wallShapeSlot' : 'angularFenceHome').append($('angularFenceFields'));
                $(shapeInWall ? 'wallShapeSlot' : 'curveNodeCountHome').append(countLabel, countHint);
            }
            if ($('dryStoneProgress')) $('dryStoneProgress').hidden = !dryStoneProfile() || !wallWorker;
            if (dryStoneProfile()) {
                const features=currentWallFeatures(), active=currentWallFeature();
                selectedWallFeatureId=active?.id??'';
                const listSignature=JSON.stringify(features);
                if(featureListSignature!==listSignature){
                    wallFeatureList.replaceChildren(...features.map(f=>el('option',{value:f.id,textContent:wallAccessory(f.choice).label+' · '+Number((100*f.fraction).toFixed(2))+'%'})));
                    featureListSignature=listSignature;
                }
                wallFeatureList.value=selectedWallFeatureId;
                wallGate.value=active?.choice??'';
                if (drag?.part === 'dry-stone-gate' || !stationDraft)
                    wallStation.value = String(Number(((active?.fraction ?? .5) * 100).toPrecision(15)));
                stationReadout();
                const gate=active;
                $('dryStoneFeatureEdit').hidden = !gate;
                $('dryStoneSwingRow').hidden = !canFlipSwing(gate?.choice);
                swing.checked = !!gate?.flipSwing;
                const fittingArmed = isWallFitting(armedWallFeature);
                $('dryStoneShapeCancel').hidden = !fittingArmed;
                $('dryStoneFeatureCancel').hidden = !armedWallFeature || fittingArmed;
                let length=0;try{length=dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius).length;}catch{}
                wallStation.min=closed()?'0':'0.01';
                const terminals=dryStoneProfile().terminations??[];
                for(const {end,button} of terminalButtons)button.hidden=!terminals.some(t=>t.end===end);
                $('dryStoneShapeHint').textContent = armedWallFeature===wallBreakChoice ? 'Approach from either side and click. Space flips the T.' :
                    splitEndsCoincident() ? 'Drag the cyan join either way along the original wall to separate its ends. Hold Shift while pulling the purple tip to lock it at 90°.' :
                    isCorner(armedWallFeature) ? 'Pick a free tip. Space flips the turn.' :
                    isEndFitting(armedWallFeature) ? 'Click a free wall endpoint.' :
                    loopBreakDraft?.stubId ? 'Space flips the T. Hold Shift while dragging the purple tip for a right angle.' :
                    stubDirectionPoints() ? 'Pull the purple tip to resize or aim; hold Shift for a right angle.' :
                    'Drag a fitting onto the wall, or click it and then click the wall.';
                $('dryStoneGateHint').textContent = (armedWallFeature && !fittingArmed
                    ? 'Click near the wall guide to place ' + wallAccessory(armedWallFeature).label + '. ' : '') +
                    (gate && length ? `${(gate.fraction*length).toFixed(2)} m from the first point. ` : '') +
                    `${features.length} attached feature${features.length===1?'':'s'}.`;
                wallStation.disabled=!wallGate.value;
                const angled = !features.length && dryStoneAngledShape(shapeKind);
                const rounded = dryStoneProfile().cornerRadius > 0;
                if (rounded) lastCornerRadius = dryStoneProfile().cornerRadius;
                $('dryStoneRounded').checked = rounded;
                $('dryStoneRoundedField').hidden = !angled;
                $('dryStoneAspectField').hidden = !['rectangle','open-rectangle'].includes(shapeKind);
                wallInputs.cornerRadius.parentElement.hidden = !angled || !rounded;
                for (const [key,input] of Object.entries(wallInputs)) input.value = String(dryStoneProfile()[key]);
                $('dryStoneWeatherNumber').textContent = dryStoneProfile().deterioration + '%';
                $('dryStoneOvergrowthNumber').textContent = dryStoneProfile().overgrowth + '%';
                $('dryStoneWeatherHint').textContent = dryStoneProfile().degradationModel === 'legacy-structure'
                    ? 'Existing damage is preserved. Moving this slider switches to weathering first.'
                    : '0–33%: dirt and moss. Above 33%: stones also start to deteriorate.';
            }
            $('modularBarrierControls').hidden = !modularProfile();
            if (modularProfile()) {
                const span = $('modularSpan');
                const widths = modularKit().spans;
                if (span.dataset.style !== modularProfile().style) {
                    span.replaceChildren(...widths.map(value => el('option', { value, textContent: Math.round(value * 100) + ' cm' })));
                    span.dataset.style = modularProfile().style;
                }
                $('modularSpanField').hidden = widths.length === 1 || cornerModular();
                span.value = modularProfile().span;
                span.disabled = !!pending || !!drag;
                const { heightIn, exposedHeightIn } = modularProfile();
                const height = exposedHeightIn ?? heightIn;
                $('modularHeightField').hidden = $('modularHeightReset').hidden = !modularProfile().style.startsWith('wattle');
                $('modularHeight').value = exposedHeightIn ?? WATTLE_EXPOSED_HEIGHT_MAX;
                $('modularHeightValue').textContent = height === undefined ? 'Stock' : Math.floor(height / 12) + '′ ' + height % 12 + '″';
                $('modularHeight').setAttribute('aria-valuetext', height === undefined ? 'Stock, 1.62 m'
                    : Math.floor(height / 12) + ' ft ' + height % 12 + ' in' + (heightIn === undefined ? '' : ', saved scaled height'));
                $('modularHeight').disabled = !!pending || !!drag;
                $('modularHeightReset').disabled = height === undefined || !!pending || !!drag;
                modularBend.hidden = !!id || shapeKind !== 'road' || !canBendModular();
                modularBend.disabled = !!pending || !!drag || !!modularProfile().catwalk || !!ctx.readOnly?.();
                modularBend.title = modularProfile().catwalk ? 'Turn off the straight-only catwalk to add a bend.' : '';
            }
            $('cedarRailControls').hidden = !cedarDesign();
            const fitCedar = $('cedarRailFitEnd');
            fitCedar.textContent = cedarFitCurve() ? 'Fit open curve' : 'Fit straight end';
            $('cedarLegacyGuide').hidden = !cedarDesign() || (!legacyCedarGuide && !cedarReplacementNote);
            $('cedarLegacyGuideStatus').textContent = legacyCedarGuide ? legacyCedarMessage : cedarReplacementNote;
            $('cedarLegacyReplace').hidden = !legacyCedarGuide;
            $('cedarLegacyReplace').disabled = !legacyCedarGuide || !!pending || !!ctx.readOnly?.() || layerBlocked() ||
                (!!ctx.connected && !ctx.connected());
            fitCedar.disabled = !!legacyCedarGuide || !!drag || !!pending || auto.awaiting || closed() || anchors.length < 2 ||
                (anchors.length > 2 && design?.profile.cedarGateBay != null) || !!ctx.readOnly?.() || layerBlocked();
            if (cedarDesign()) {
                cedarGate.checked = design.profile.cedarGateBay != null;
                cedarGate.disabled = !!legacyCedarGuide || !!drag || !!pending || auto.awaiting || !!ctx.readOnly?.();
                cedarGateBay.value = String(design.profile.cedarGateBay ?? 0);
                cedarGateBay.disabled = cedarGate.disabled;
                $('cedarGateBayRow').hidden = $('cedarGateHint').hidden = !cedarGate.checked;
            }
            $('monolithCircleFields').hidden = !monolithMode();
            const templated = !!monolithTemplate.value;
            const barrier = stoneBarrier();
            $('monolithTemplateField').hidden = barrier;
            for (const { asset, option } of stoneOptions) option.hidden = option.disabled = barrier && !MENHIR_UPRIGHTS.includes(asset);
            $('monolithScaleValue').textContent = Math.round(100 * monolithScale) + '%';
            monolithScaleInput.disabled = monolithLinkScale.disabled = !!pending || !!drag;
            const counted = monolithLayout.value === 'count';
            const templateStone = $('monolithTemplateStone');
            templateStone.hidden = templateStone.disabled = !templated;
            $('monolithStoneTypeHint').hidden = monolithTemplate.value !== 'stonehenge';
            $('monolithCustomOptions').hidden = templated;
            $('monolithTemplateOptions').hidden = $('monolithConditionSliders').hidden = !templated && !barrier;
            $('monolithAngularRow').hidden = !barrier;
            $('monolithLintelField').hidden = monolithTemplate.value !== 'stonehenge';
            $('monolithFullField').hidden = monolithTemplate.value !== 'stonehenge';
            monolithFull.disabled = monolithLintels.disabled = !!pending || !!drag;
            $('monolithAgeValue').textContent = monolithAge.value + '%';
            $('monolithImperfectionValue').textContent = monolithImperfection.value + '%';
            const openOutline = anchors.length > 0 && !closed();
            $('monolithTemplateHint').hidden = !openOutline || barrier;
            monolithTemplate.disabled = !!pending || !!drag || openOutline;
            monolithAge.disabled = monolithImperfection.disabled = monolithSeed.disabled =
                !!pending || !!drag || (openOutline && !barrier);
            $('monolithGapField').hidden = counted || templated;
            $('monolithCountField').hidden = !counted;
            $('monolithGapValue').textContent = Number(monolithGap.value).toFixed(2) + ' m';
            monolithCount.min = closed() ? '3' : '2';
            monolithLayout.disabled = monolithUpright.disabled = monolithGap.disabled = monolithCount.disabled = !!pending;
        }
        const hasOutline = !!id || anchors.length > 0;
        const canFreeform = generated() && anchors.length >= minimum() && !ctx.readOnly?.() && !layerBlocked() && (!dryStoneProfile() || openShape());
        kind.disabled = !!legacyCedarGuide || !!constructionPreview() || !!pending || !!drag || auto.awaiting ||
            (!!design && !terrainDesign() && !lakeDesign() && !palisadeDesign()) || (hasOutline && !canFreeform);
        list.disabled = !!pending || auto.awaiting;
        material.disabled = width.disabled = !!pending || !!design;
        for (const name of ['Apply', 'Cancel', 'Close']) $('paintCurve' + name).disabled = !!pending || auto.awaiting;
        $('paintCurveApply').textContent = autoSaved() && auto.failure ? 'Retry Apply' : 'Apply';
        $('paintCurveApply').dataset.applyReady = 'false';
        $('paintCurveWidthLabel').hidden = fill() || !!design || monolithMode();
        if (palisadePanel) palisadePanel.hidden = !palisadeDesign();
        if (profilePanel) {
            profilePanel.hidden = !design;
            const generates = generationKind();
            const label = dryStoneProfile() ? 'Wall · Dry-stone field wall' : constructionType() ? 'Palisade · ' + ({
                wood: 'Wooden stakes', tied: 'Tied Picket', stone: 'Standing stones', crib: 'Crib-log',
            })[constructionType()] : modularKit()?.label ?? (cedarDesign() ? 'Cedar rail fence' : stoneBarrier() ? 'Stone palisade' : monolithMode() ? 'Megalith' :
                palisadeDesign() ? 'Wooden palisade' : drawChoice(design?.featureKind)?.label ?? 'Custom design');
            $('paintCurveHeading').textContent = design
                ? label + (dryStoneProfile() ? '' : generates ? (savedGeneration() ? ' · generated' : id ? ' · saved design' : ' · preview') : ' · design only')
                : drawMode() === 'shape'
                  ? 'Draw shape'
                  : 'Road / closed shape';
            const help = $('drawDesignHelp');
            help.hidden = !design;
            const guidance = cedarAngular() ? 'Click along the guide; drag its nodes or handles to reshape the angular fence. Corner and Smooth change the guide. Saved edits apply on release. Enter places a new fence; Escape cancels. '
                : zigzag()
                ? 'Click the two ends of the baseline. The fence alternates left and right along it. '
                : angular()
                ? (cornerModular() ? 'Click each corner. Legs snap to whole bays and the nearest qualified turn. ' : 'Click each corner to connect straight sides. ') + 'Enter applies; Escape cancels. '
                : generated() && anchors.length >= minimum()
                  ? 'Drag the outline or a handle to resize. Choose freeform to deform it. Enter applies; Escape cancels. '
                  : shapeKind === 'open-rectangle'
                    ? 'Click opposite corners to draw three sides. Enter applies; Escape cancels. '
                    : splineWattle()
                      ? 'Click points and drag the spline handles. The fitted 60 cm bays turn at the uprights. '
                      : explicitBezier() ? 'Click to place straight legs. Select a node and choose Bézier to give it curve handles. Enter applies; Escape removes the last new point. '
                      : 'Click to place points; drag handles to curve; Enter applies; Escape removes the last new point. ';
            const limits = 'Both sides only; Base and destination must be visible and unlocked. Crossings are not supported.';
            const waterHelp =
                'Dry bed by default; choose Explicit water source and set a level to flood a bounded bed. No cross-area flow or inferred water levels. Select a bed material to paint the ground.';
            const terrainHelp =
                'Paint uses the full width, relative to start → end; a filled region paints its interior instead. Density (sparse → impassable) and blocking are generation intent only; no trees are generated. Enable cliff relief to raise or lower native terrain.';
            help.textContent = modularProfile()
                ? zigzag() ? guidance
                : shapeKind === 'circle' ? 'Click two points to centre the fixed-size circle. Drag to move it.'
                : cornerModular() && shapeKind !== 'road' ? guidance
                : (modularKit().turn ? 'Rigid 60 cm bays turn 10° at each join. ' : '') +
                  'Drag on level ground to start. Drag an endpoint to resize, or drag the line to move the whole fence.' +
                  (canBendModular() ? modularProfile().catwalk ? ' A catwalk keeps this run straight.' :
                      ' Click a third point or choose Add bends for measured turns.' : '')
                : guidance +
                (cedarDesign() ?
                    (leanOptions().cedarPitchQualified === true ? 'Rail bays can follow grades up to 40° (visual fit only). ' : 'Use level ground. ') +
                    (autoSaved() ? 'Saved edits apply automatically on release or a valid setting change. ' : '') +
                    'Fit seats full-length rails without moving the start. Cedar gates need a straight, level run.' : monolithMode()
                    ? (id ? 'Resize saves on release. ' : '') +
                      (monolithTemplate.value
                          ? 'Degradation progressively leans and topples stones and dislodges raised lintels. Imperfection varies stone positions.'
                          : stoneBarrier()
                            ? 'Draw the barrier spline. Apply saves the Menhirs and spline together.'
                            : 'Choose a template or draw a custom spline. Apply saves the spline and its stone group together.')
                    : palisadeDesign()
                    ? (autoSaved() ? 'Saved edits apply automatically on release or a valid setting change. ' : '') +
                      'Drag a node, handle or line to reshape. Move whole spline moves the entire fence. Gates face left of the course.'
                    : generates === 'road'
                      ? 'Apply paints the selected road material at the specified full width. Optional grading uses eased banks; walkability is not guaranteed. ' +
                        limits
                      : generates === 'stream'
                        ? 'Apply cuts a stream bed. Width at least 1.25 m, depth 0.25–10 m. ' + waterHelp + ' ' + limits
                        : lakeDesign()
                          ? 'Choose a closed freeform or shape preset. New profiles fit narrow interiors; legacy profiles keep the original bank width. ' +
                            waterHelp
                          : coastDesign()
                            ? 'Draw an open shoreline from start to end. Only the selected sea side is cut. A shallow shelf descends to the seaward limit; dry edges may be clipped, wet edge or spill constraints reject Apply. ' +
                              waterHelp
                            : (design?.profile.cliffGeometry
                                  ? 'Apply generates cliff or ridge relief. '
                                  : designMaterial() === null
                                    ? 'Design only: No paint selected. '
                                    : 'Apply paints native ground. ') + terrainHelp);
            if (dryStoneProfile()) help.textContent = (angular() ? 'Click each corner to add a straight leg. Select an endpoint and Extend to add legs to an applied wall. '
                : zigzag() ? 'Click the two baseline ends. Set the turn and lead-in above. '
                : generated() ? 'Click opposite bounding corners, then drag a node to resize the preset. '
                : 'Click points to draw an open or closed smooth wall. ') +
                'Enable Rounded corners to set a radius. Constrain aspect ratio or hold Shift to keep proportions while resizing. Apply saves the fitted wall and its attached native gate, if any.';
            if (waterfallDesign()) {
                $('paintCurveHeading').textContent = id ? 'Waterfall · saved lip' : 'Waterfall · preview';
                help.textContent = guidance + 'The cyan line is the lip; blue lines preview the drop. Height 0 follows the ground. Apply saves only waterfall metadata, not terrain or paint.';
            }
            if (generates && id && !savedGeneration()) help.textContent += ' This saved design remains linework until Apply.';
            if (waterDesign() && id && savedGeneration() && !sheet().paintCurves.find(c => c.id === id)?.profile?.waterMode)
                help.textContent += ' Legacy water is retained until Apply; select an explicit source to keep water when editing.';
            $('drawWidthField').hidden = waterfallDesign() || palisadeDesign() || lakeDesign() || (terrainDesign() && fill());
            if ($('drawLevelGroundField')) $('drawLevelGroundField').hidden = design?.featureKind !== 'road';
            if ($('drawCliffGeometryFields')) $('drawCliffGeometryFields').hidden = design?.featureKind !== 'cliff';
            $('drawHeightField').hidden = palisadeDesign() || generates === 'road';
            $('drawDensityField').hidden = !terrainDesign();
            $('drawBlockingField').hidden = !terrainDesign();
            $('drawSideField').hidden = waterfallDesign() || palisadeDesign() || sectionDesign();
            fallSoundField.hidden = !waterfallDesign();
            $('drawWidthLabel').textContent = coastDesign() ? 'Seaward width (m)' : 'Width (m)';
            $('drawBankWidthLabel').textContent = coastDesign() ? 'Shore / shelf width (m)' : 'Bank width (m)';
            $('drawPlacementField').hidden = !terrainDesign();
            $('drawPlacementHint').hidden = !terrainDesign() || !fill();
            $('drawMaterialField').hidden = !roadDesign() && !terrainDesign() && !waterDesign();
            $('drawMaterialLabel').textContent = roadDesign() ? 'Road material' : waterDesign() ? 'Bed material' : 'Ground material';
            $('drawWaterModeField').hidden = !waterDesign();
            $('drawWaterLevelField').hidden = !waterDesign();
            $('drawBankWidthField').hidden = !sectionDesign();
            $('drawDepthPresetField').hidden = !lakeDesign();
            $('drawCapDepthField').hidden = !lakeDesign() || design?.profile.depthPreset !== 'capped-bell-v1';
            $('drawSeaSideField').hidden = !coastDesign();
            bankWidth.min = coastDesign() ? '0.625' : '0.1';
            profileFields.width.min = generates === 'stream' || coastDesign() ? '1.25' : '0.1';
            profileFields.height.min = waterDesign() ? '0.25' : design?.profile.cliffGeometry ? '-50' : '0';
            profileFields.height.max = waterfallDesign() ? '200' : waterDesign() ? '10' : design?.profile.cliffGeometry ? '50' : '100';
            for (const option of Array.from(profileFields.side.options ?? []))
                option.disabled = (generates === 'road' || generates === 'stream') && option.value !== 'both';
            $('paintCurveHelp').hidden = !!design;
            $('paintCurveKindLabel').hidden = !!dryStoneProfile() || zigzag() || !!modularKit()?.turn || (!!design && !terrainDesign() && !lakeDesign() && !palisadeDesign());
            $('paintCurveMaterialLabel').hidden = !!design || monolithMode();
            const destination = $('drawDestination');
            destination.hidden = !design && drawMode() !== 'shape';
            const layerId = design?.layerId ?? 'base';
            destination.textContent =
                'Destination: ' +
                (stateOf(sheet()).layers.find(l => l.id === layerId)?.name ??
                    (layerId === TERRAIN_LAYER.id ? TERRAIN_LAYER.name : layerId === PALISADE_LAYER.id ? PALISADE_LAYER.name : layerId));
            const disabled = !design || !!pending || !!ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected());
            for (const input of [
                ...Object.values(profileFields),
                ...reliefInputs,
                paintPlacement,
                drawMaterial,
                waterMode,
                waterLevel,
                bankWidth,
                depthPreset,
                capDepth,
                seaSide,
                fallSound,
            ])
                input.disabled = disabled;
            for (const input of [...palisadeInputs, gapExact]) if (input) input.disabled = disabled || !!drag || !woodenDesign();
            if (leanInput) leanInput.disabled ||= !leanEnabled();
            if (angleInput) angleInput.disabled ||= !leanEnabled();
            const baseTerrain = stateOf(sheet()).layers.find(l => l.id === 'base');
            for (const input of bermInputs) input.disabled = !!constructionPreview() || disabled || !!drag || !woodenDesign() || !baseTerrain?.visible || baseTerrain.locked;
            const gateDisabled = !!constructionPreview() || disabled || !woodenDesign() || !!drag || anchors.length < minimum();
            const gateHint = $('palisadeGateQuickHint');
            if (gateHint) gateHint.textContent = !woodenDesign()
                ? 'These gate controls are for Wooden stakes only.'
                : anchors.length < minimum() ? 'Draw the run first to enable gate placement.'
                : 'Drag a gate’s gold or cyan handle along the spline. Red indicates an invalid fit.';
            for (const input of [gateList, gateKind, gateDistance, ...gateButtons, ...quickGates.map(([, button]) => button)])
                if (input) input.disabled = gateDisabled;
            const hasGateBerm = woodenDesign() && !!design.profile.palisade.berm;
            $('palisadeGateBermRow').hidden = $('palisadeGateBermHint').hidden = !hasGateBerm;
            $('palisadeGateBermLabel').textContent = selectedGateId ? 'Selected gate placement' : 'New gate placement';
            gateBerm.disabled = gateDisabled || !hasGateBerm;
            if (gateButtons[1]) gateButtons[1].disabled = gateDisabled || !selectedGateId;
            if (gateButtons[2]) gateButtons[2].disabled = gateDisabled || !selectedGateId;
            if (gateButtons[3]) gateButtons[3].disabled = gateDisabled || selected < 0;
            if (fitEndButton)
                fitEndButton.disabled =
                    !!constructionPreview() || disabled ||
                    !!drag ||
                    !woodenDesign() ||
                    closed() ||
                    anchors.length !== 2 ||
                    !!design?.profile.palisade?.gates?.length ||
                    !palisadeError;
            if (palisadeDesign()) {
                $('paintCurveApply').disabled =
                    !!legacyCedarGuide || disabled ||
                    auto.awaiting ||
                    !!drag ||
                    anchors.length < minimum() ||
                    (!auto.failure && (!!palisadeError || (autoSaved() && draftSignature() === loadedDraft && !auto.hasWork)));
                $('paintCurveApply').title = legacyCedarGuide ? 'Preview a replacement guide first.' : auto.failure || palisadeError;
            } else $('paintCurveApply').title = '';
            if (dryStoneProfile()) {
                $('paintCurveApply').disabled ||= !!armedWallFeature || splitEndsCoincident() || !wallReady || wallSignature !== draftSignature() || (!!id && draftSignature() === loadedDraft);
                $('paintCurveApply').title = splitEndsCoincident() ? 'Drag the cyan join along the original wall to separate its ends.' :
                    wallReady ? (loopBreakDraft?.stubId ? 'Save the wall and attached T branch.' : 'Save the fitted wall and its attached gate, if any.') :
                    $('dryStoneStatus').textContent || 'Draw the wall to check its fit.';
                wallGate.disabled=disabled||!!drag||!!roundedBreak;
                wallFeatureList.disabled=wallGate.disabled;
                swing.disabled=wallGate.disabled||!canFlipSwing(currentWallFeature()?.choice);
                wallStation.disabled=wallGate.disabled||!currentWallFeature();
                $('dryStoneFeatureRemove').disabled = wallStation.disabled;
                for(const {button} of terminalButtons)button.disabled=wallGate.disabled;
                ctx.syncWallFeatures?.({ armed: armedWallFeature, attached: [...currentWallFeatures().map(f=>f.choice),...(dryStoneProfile().terminations??[]).map(t=>t.choice)], disabled: wallGate.disabled });
                for (const tile of fittingTiles.children) {
                    const reason = wallFittingBlock(tile.dataset.feature);
                    tile.draggable = !reason;
                    tile.setAttribute('aria-disabled', String(!!reason));
                    tile.title = reason || (isEndFitting(tile.dataset.feature) ? 'Drop on a free endpoint.' : 'Drop on a straight section to fit a T-junction automatically.');
                }
                for (const input of [...Object.values(wallInputs), $('dryStoneRounded'), $('dryStoneAspect')]) input.disabled = disabled || !!drag;
            }
            if (waterfallDesign()) $('paintCurveApply').disabled = disabled || !!drag || inserting || anchors.length < minimum();
            const apply = $('paintCurveApply');
            apply.dataset.applyReady = String(!apply.disabled && !drag && !inserting &&
                anchors.length >= minimum() && (!autoSaved() || !!auto.failure) &&
                (!id || draftSignature() !== loadedDraft || !!auto.failure));
            paintPlacement.disabled = disabled || !terrainDesign() || fill();
            waterLevel.disabled = disabled || !waterDesign() || design.profile.waterMode !== 'source';
            capDepth.disabled = disabled || !lakeDesign() || design.profile.depthPreset !== 'capped-bell-v1';
            seaSide.disabled = disabled || !coastDesign();
            renderWaterSection();
            for (const option of kind.children) {
                if (dryStoneProfile()) {
                    option.hidden = !DRY_STONE_SHAPES.some(([shape]) => shape === option.value);
                    option.disabled = option.hidden || (hasOutline && option.value !== shapeKind && !(canFreeform && option.value === 'open-polyline'));
                    continue;
                }
                option.hidden = option.value === 'open-zigzag' || (option.value === WATTLE_SPLINE && modularProfile()?.style !== 'wattle') || (curveGeometry.isOpenBarrierShape(option.value) && (!palisadeDesign() || monolithMode() && !stoneBarrier()))
                    || (!!modularProfile() && option.value !== 'road' && !modularCornerShape(modularProfile(), option.value));
                option.disabled = option.hidden || (!!modularProfile()?.catwalk && option.value !== 'road') || (hasOutline
                    ? option.value !== shapeKind && !(canFreeform && option.value === (openShape() ? 'open-polyline' : 'freeform'))
                    : option.value === 'road'
                      ? drawMode() === 'shape' || lakeDesign()
                      : !!design && !terrainDesign() && !lakeDesign() && !palisadeDesign());
            }
        }
        refreshStraightBay();
        if (dryStoneProfile()) for (const [shape, button] of wallOutlineButtons) {
            const option = Array.from(kind.children).find(option => option.value === shape);
            const selected = shape === shapeKind;
            button.disabled = kind.disabled || !option || option.disabled;
            button.classList.toggle('armed', selected);
            button.setAttribute('aria-pressed', String(selected));
        }
        $('paintCurveShapeActions').hidden = !closed() && !palisadeDesign() && !explicitBezier();
        moveShape.textContent = palisadeDesign() ? 'Move whole spline' : 'Move whole shape';
        fillLabel.hidden = !closed() || palisadeDesign() || monolithMode();
        fillInput.checked = fill();
        fillInput.disabled =
            !closed() ||
            palisadeDesign() ||
            lakeDesign() ||
            !!id ||
            !!pending ||
            !!drag ||
            inserting ||
            !!ctx.readOnly?.() ||
            (ctx.connected && !ctx.connected());
        fillInput.title = id ? 'Saved paint mode cannot be changed; delete the saved shape before creating a different mode.' : '';
        moveShape.disabled =
            !!legacyCedarGuide || !!constructionPreview() || !!pending ||
            inserting ||
            anchors.length < minimum() ||
            !!ctx.readOnly?.() ||
            layerBlocked() ||
            (!!ctx.connected && !ctx.connected());
        moveShape.classList.toggle('active', moving);
        moveShape.setAttribute?.('aria-pressed', String(moving));
        corner.hidden = smooth.hidden = discreteHandles() || !!dryStoneProfile();
        smooth.textContent = explicitBezier() ? 'Bézier' : 'Smooth';
        smooth.title = explicitBezier() ? 'Add adjustable Bézier handles to the selected node.' : 'Restore automatic handles at the selected node.';
        corner.disabled = smooth.disabled =
            !!legacyCedarGuide || !!constructionPreview() || (!!modularProfile() && !splineWattle()) || generated() ||
            !!pending || inserting || selected < 0 || !!ctx.readOnly?.() || layerBlocked() || (!!ctx.connected && !ctx.connected());
        const reason = savedRoadBlock();
        deleteRoad.disabled = !!reason;
        deleteRoad.title =
            reason ||
            (palisadeDesign() ? 'Delete the owned palisade Things and spline; Undo restores them.' : '') ||
            (design
                ? savedGeneration()
                    ? 'Delete the generated feature and restore its owned terrain; Undo restores it.'
                    : 'Delete the saved design line; Undo restores it.'
                : `Delete the saved ${curveLabel()} and restore its owned paint (${bindings.label('selection.delete')})`);
        const repaintBlock = savedRoadBlock('repainting');
        repaintRoadButton.hidden = !!design;
        repaintRoadButton.disabled = !!design || !!repaintBlock;
        repaintRoadButton.title = repaintBlock || 'Restore the saved paint footprint, recording clipped paint as its new underlay';
    }
    async function removeRoad() {
        const reason = savedRoadBlock();
        if (reason) {
            say(reason);
            return;
        }
        if (waterfallDesign()) return submitFall(true);
        const a = sheet(),
            saved = id,
            label = design ? (drawChoice(monolithMode() ? 'structure' : design.featureKind)?.label ?? 'Design line') : closed() ? 'Shape' : 'Road',
            deletionNotice = design
                ? savedGeneration()
                    ? `${label} deleted. Undo restores the generated feature.`
                    : `${label} deleted. Undo restores the design record.`
                : `${label} deleted. Undo restores the record and its paint.`;
        const command = operation({ type: 'brush', tool: 'paint', curve: { action: 'delete', id: saved, base } });
        const { version } = command.curve;
        pending = version;
        refreshDelete();
        try {
            await submit(command, version);
            if (sheet() !== a) return;
            // A host patch may already have cleared this editor. Never clear
            // another road or a new draft chosen while the command was pending.
            if (pending === version) {
                if (drawMode()) finishDraw();
                else clear();
                refreshList();
                ctx.onRoadDeleted?.(saved);
                say(deletionNotice);
            } else if (!enabled && !a.paintCurves.some(c => c.id === saved)) {
                say(deletionNotice);
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    }
    deleteRoad.onclick = removeRoad;
    repaintRoadButton.onclick = async () => {
        const reason = savedRoadBlock('repainting');
        if (reason) {
            say(reason);
            return;
        }
        const a = sheet(),
            saved = id,
            label = closed() ? 'Shape' : 'Road';
        const command = operation({ type: 'brush', tool: 'paint', curve: { action: 'repaint', id: saved, base } });
        const { version } = command.curve;
        pending = version;
        refreshDelete();
        try {
            await submit(command, version);
            if (sheet() === a && pending === version && id === saved) {
                // A guest receipt can arrive before its patch. The accepted
                // version is known; the stale guard waits for the local patch.
                // Geometry is unchanged, so keep the selected anchor and draft.
                base = version;
                retry = null;
                say(`${label} repainted. Undo restores the previous paint.`);
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    };
    function clearPreview(clearFill = true) {
        profileReach = previewCut = null;
        palisadeError = '';
        clearGhost();
        if (clearFill) {
            view.clearCurveFillPreview?.();
            view.setCurveThingSuppression?.(sheet(), []);
        }
        group.removeFromParent();
        for (const child of group.children) {
            child.geometry.dispose();
            child.material.dispose();
        }
        group.clear();
        targets = [];
        path = [];
    }
    function ground(p) {
        const a = sheet(),
            x = Math.max(0, Math.min(a.sizeX, p.x)),
            y = Math.max(0, Math.min(a.sizeY, p.y));
        return new THREE.Vector3(x, a.heightAt(x, y) + 0.18, a.sizeY - y);
    }
    function draw(points, color, size = 0) {
        if (!points.length) return;
        const g = new THREE.BufferGeometry().setFromPoints(points.map(ground));
        const item = size
            ? new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: !!dryStoneProfile() || !view.splineXray }))
            : new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: !!dryStoneProfile() || !view.splineXray }));
        item.material.depthWrite = false;
        item.renderOrder = size ? 9 : 8;
        group.add(item);
    }
    const reviewBox=$('wallJoinReview');
    let joinPreview=null;
    const joinGlyphs=new Map();
    function drawJoinGlyph(point,state){
        let texture=joinGlyphs.get(state);
        if(!texture){
            const image=document.createElement('canvas');
            image.width=image.height=48;
            const ink=image.getContext('2d');
            ink.lineJoin='round';
            const mark=()=>{ink.beginPath();ink.moveTo(24,4);ink.lineTo(44,24);ink.lineTo(24,44);ink.lineTo(4,24);ink.closePath();};
            mark();ink.lineWidth=6;ink.strokeStyle='#202124';ink.stroke();
            ink.lineWidth=3;ink.strokeStyle=state==='linked'?'#58e9db':'#ffbb54';ink.stroke();
            if(state==='linked'){
                ink.strokeStyle='#58e9db';ink.lineWidth=4;ink.beginPath();ink.moveTo(13,24);ink.lineTo(35,24);ink.stroke();
            }
            texture=new THREE.CanvasTexture(image);joinGlyphs.set(state,texture);
        }
        const geometry=new THREE.BufferGeometry().setFromPoints([ground(point)]);
        const material=new THREE.PointsMaterial({map:texture,size:26,sizeAttenuation:false,transparent:true,alphaTest:.2,depthWrite:false});
        const glyph=new THREE.Points(geometry,material);
        glyph.name=state==='linked'?'Linked wall end':'Touching wall end without a join';
        glyph.renderOrder=11;group.add(glyph);
    }
    const joinsVisible=(a,w)=>w.profile?.dryStone&&curveLayer(a,w)?.visible;
    function drawJoinReview(a) {
        reviewBox.replaceChildren();
        const wall=savedRecord(id);
        if(!wall?.profile?.dryStone||draftSignature()!==loadedDraft||drag||armedWallFeature)return;
        const walls=a.paintCurves.filter(w=>joinsVisible(a,w));
        const review=wallJoinReview(walls,wall);
        if(review.group.size>1){
            const points=[];
            for(const w of walls)if(w.id!==id&&review.group.has(w.id)){
                const samples=wallJoinPath(w)?.path.samples??[];
                for(let i=1;i<samples.length;i++)points.push(ground(samples[i-1]),ground(samples[i]));
            }
            if(points.length){
                const g=new THREE.BufferGeometry().setFromPoints(points);
                const line=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0x58e9db,transparent:true,opacity:.65,depthWrite:false,depthTest:false}));
                line.name='Linked wall group';line.renderOrder=8;group.add(line);
            }
        }
        const counts={linked:0,missed:0,open:0,stale:0};
        for(const marker of review.endpoints){
            counts[marker.state]++;
            if(marker.state==='open')continue;
            drawJoinGlyph(marker.point,marker.state);
            if(marker.state==='stale'||marker.candidate?.atEnd||marker.ambiguous){
                const reason=marker.state==='stale'?'Saved seat unavailable':marker.ambiguous?'Several nearby walls':'End contact · extend or add a corner';
                reviewBox.append(el('p',{textContent:(marker.end?'Far end: ':'Start: ')+reason}));
                continue;
            }
            if(marker.state==='missed'){
                targets.push({...marker.point,part:'wall-join-review',end:marker.end});
                const title=marker.end?'Far end':'Start';
                const button=el('button',{type:'button',textContent:title+' · review join'});
                button.addEventListener('click',()=>previewWallJoin(marker.end));
                reviewBox.append(button);
            }
        }
        reviewBox.prepend(el('p',{textContent:`${review.group.size} wall(s) in group · ${counts.linked} linked · ${counts.missed} near but unjoined · ${counts.open} open${counts.stale?` · ${counts.stale} unavailable`:``}`}));
        if(joinPreview?.wall!==id||joinPreview.base!==base)return;
        draw(joinPreview.record.anchors,0xe8a1ff);
        for(const h of joinPreview.hosts){
            const entry=wallJoinPath(savedRecord(h.id));
            if(entry){const pos=h.station*entry.path.length;draw([entry.path.at(pos-.6),entry.path.at(pos),entry.path.at(pos+.6)],0x58e9db);}
        }
        const commit=el('button',{type:'button',textContent:'Connect wall',id:'confirmWallJoin'});
        commit.addEventListener('click',()=>void applyWallJoinReview());
        const cancel=el('button',{type:'button',textContent:'Cancel join preview'});
        cancel.addEventListener('click',()=>{joinPreview=null;redraw();});
        reviewBox.append(el('p',{textContent:'Preview only. Connect wall confirms the highlighted seats.'}),commit,cancel);
    }
    function previewWallJoin(end){
        const blocked=savedRoadBlock('reviewing the join');
        if(blocked)return say(blocked);
        try{
            const a=sheet(),wall=savedRecord(id),walls=a.paintCurves.filter(w=>joinsVisible(a,w));
            const marker=wallJoinReview(walls,wall).endpoints[end];
            if(!marker?.candidate||marker.ambiguous)throw new Error('No unambiguous nearby wall. Adjust the end before joining.');
            const target=marker.candidate.id,record=planWallJoinRepair(a,wall,end,target);
            const hosts=[[record.junctionStubOf,record.junctionStation],[record.junctionTargetOf,record.junctionTargetStation]]
                .filter(([id])=>id).map(([id,station])=>({id,station,version:savedRecord(id).version}));
            joinPreview={wall:id,base,end,target,record,hosts};
            $('wallSnapBox').open=true;
            redraw();
        }catch(error){joinPreview=null;redraw();say(error.message);}
    }
    async function applyWallJoinReview(){
        const proposal=joinPreview;
        if(!proposal||proposal.wall!==id||proposal.base!==base)return;
        const blocked=savedRoadBlock('connecting the wall');
        if(blocked)return say(blocked);
        const area=sheet(), saved=id, command=operation({type:'brush',tool:'paint',
            curve:{id:saved,base,action:'repair-wall-join',end:proposal.end,hostId:proposal.target,hosts:proposal.hosts}});
        const version=command.curve.version;
        pending=version;joinPreview=null;redraw();
        try{
            await submit(command,version);
            if(area!==sheet()||saved!==id||pending!==version)return;
            if(savedRecord(saved)?.version===version)load(savedRecord(saved));
            say('Wall connected. Undo restores the disconnected wall.');
        }catch(error){say(error.message);}
        finally{if(pending===version)pending=null;redraw();}
    }
    function drawStonePreview(stones, ref) {
        const a = sheet(), segments = [];
        for (const stone of stones) {
            const preview = { ...stone, blueprint: stone.blueprint ?? ref, kind: 'placeable' };
            const spec = MONOLITH_ASSETS.find(s => s.ref === preview.blueprint);
            const height = spec.height * readStoneScale(preview);
            const pose = readStoneAgePose(preview);
            const angle = pose?.radians ?? 0;
            const x = stone.x, z = a.sizeY - stone.y, y = stone.z + (stone.zOffset ?? 0) + (pose?.lift ?? 0) + 0.08;
            if (preview.blueprint === 'fx_mnl03') {
                const span = spec.length * readStoneScale(preview) * readLintelLength(preview) / 2;
                const pitch = readLintelPitch(preview);
                for (const end of [-span, span]) {
                    const along = end * Math.cos(pitch) - height * Math.sin(pitch);
                    segments.push(x + along * Math.cos(stone.bearing), y + height * Math.cos(pitch) + end * Math.sin(pitch),
                        z - along * Math.sin(stone.bearing));
                }
                continue;
            }
            const reach = height * Math.sin(angle);
            segments.push(x, y, z,
                x - Math.sin(stone.bearing) * reach, y + height * Math.cos(angle), z - Math.cos(stone.bearing) * reach);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3));
        group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xe5c995, depthTest: !view.splineXray })));
    }
    function renderWaterSection() {
        const panel = $('drawDepthSection');
        panel.hidden = !sectionDesign();
        if (panel.hidden) return;
        const p = design.profile;
        try {
            if (coastDesign() && !validCoastProfile(p)) throw new Error('Invalid coastline width or shelf.');
            const section = waterDepthSection(design.featureKind, p, profileReach ?? undefined);
            const depth = Math.max(p.height, 0.25);
            const points = section.samples.map(([x, d]) => [34 + (226 * x) / section.width, 13 + (62 * d) / depth]);
            const line = points.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2)).join(' ');
            $('drawDepthLine').setAttribute('d', line);
            $('drawDepthArea').setAttribute('d', points.length ? line + ' L260 13 L34 13 Z' : '');
            $('drawDepthMax').textContent = depth.toFixed(2) + ' m';
            $('drawDepthSpan').textContent = section.width.toFixed(2) + ' m';
            $('drawDepthOrientation').textContent = coastDesign()
                ? p.seaSide === 'left'
                    ? 'Sea ← shoreline / land'
                    : 'Land / shoreline → sea'
                : 'Shore → basin centre → shore';
            const fitted = lakeDesign() && profileReach !== null && isAnalyticLakePreset(p.depthPreset) && profileReach < p.bankWidth;
            const note =
                (profileReach === null && lakeDesign() ? 'Nominal section; draw an outline to fit the reach. ' : '') +
                (fitted ? 'Bank width fitted to ' + profileReach.toFixed(2) + ' m interior reach. ' : '') +
                (previewCut === null ? '' : 'Map dots: pale to deep blue, planned cut scale 0–' + previewCut.toFixed(2) + ' m. ') +
                'Section shows target depth, not existing ground elevation.';
            $('drawDepthNote').textContent = note;
        } catch (err) {
            $('drawDepthLine').setAttribute('d', '');
            $('drawDepthArea').setAttribute('d', '');
            $('drawDepthNote').textContent = err.message;
        }
    }
    function drawBedPreview(samples) {
        if (!samples?.length) return;
        const a = sheet(),
            positions = [],
            colors = [];
        const relief = !!(design.profile.cliffGeometry || design.profile.levelGround);
        previewCut = Math.max(0.001, Math.abs(design.profile.height));
        for (const [, under, owned] of samples) previewCut = Math.max(previewCut, Math.abs(under - owned));
        const shallow = new THREE.Color(0x9ae6ff),
            deep = new THREE.Color(0x164acb),
            raised = new THREE.Color(0xf3ac45);
        for (const [k, under, owned] of samples) {
            const point = ground({ x: (k % a.nx) * SPACING, y: Math.floor(k / a.nx) * SPACING });
            positions.push(point.x, point.y + 0.04, point.z);
            const c = shallow.clone().lerp(relief && owned > under ? raised : deep, Math.min(1, Math.abs(under - owned) / previewCut));
            colors.push(c.r, c.g, c.b);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const item = new THREE.Points(
            geometry,
            new THREE.PointsMaterial({
                size: 4,
                sizeAttenuation: false,
                vertexColors: true,
                depthTest: !view.splineXray,
                depthWrite: false,
                transparent: true,
                opacity: 0.85,
            }),
        );
        item.renderOrder = 7;
        group.add(item);
    }
    // Explicit draft mutations only. Loading, redraw and peer refresh remain pure.
    function fitDraft({ start = anchors, part = 'settings', index = -1, resetGates = false, gateBaseline = null } = {}) {
        if (!woodenDesign() || constructionPreview()) return;
        palisadeFitFailure = palisadeDragNotice = palisadeNoticeSignature = '';
        if (anchors.length < minimum()) return;
        if (resetGates || !palisadeGateReference) palisadeGateReference = structuredClone(start);
        if (zigzag() && requestedAngularLead !== undefined && !gateBaseline) {
            // Don't silently change the builder's explicit first leg to
            // achieve a terminal fit. Report the remaining fit problem.
            try { palisadePlan(); } catch (err) { palisadeFitFailure = err.message; }
            palisadeNoticeSignature = draftSignature();
            return;
        }
        try {
            const measured = gateBaseline ? null : measuredWoodOutline(sheet(), gateDraft());
            if (measured) {
                const path = closed() ? measured.path.slice(0, -1) : measured.path;
                const qualified = path.map(p => cornerPoint(p.x, p.y));
                palisadePlan(qualified);
                anchors = qualified;
                palisadeDragNotice = 'Measured 90° fit · one shared picket per corner.';
            } else if (gateBaseline) {
                const fit = refitPalisadeGates(sheet(), { ...gateBaseline, anchors }, gateBaseline, proposal =>
                    palisadePlan(proposal.anchors, { ...design, profile: proposal.profile }),
                );
                design = { ...design, profile: fit.record.profile };
                palisadeGateReference = structuredClone(anchors);
                palisadeFitFailure = fit.error ? fit.error.replace(/[.!?]$/, '') + '. Move the gate or reshape the fence to finish.' : '';
                palisadeDragNotice = fit.notice;
                refreshGateList();
            } else {
                const fit = fitPalisadeDraft(
                    sheet(),
                    gateDraft(),
                    { start, part, index, gateReference: palisadeGateReference, leanOptions: leanOptions() },
                    candidate => palisadePlan(candidate),
                );
                anchors = fit.anchors;
                palisadeDragNotice = fit.notice;
                if (gateMarkers().length) palisadeGateReference = structuredClone(anchors);
            }
        } catch (err) {
            // The raw proposal stays visible and invalid, not a frozen
            // previous fit masquerading as a successful pointer movement.
            palisadeFitFailure = err.message;
        }
        palisadeNoticeSignature = draftSignature();
    }
    function guardDraftFit() {
        if (palisadeFitFailure && palisadeNoticeSignature === draftSignature()) throw new Error(palisadeFitFailure);
    }
    function palisadePlan(candidate = anchors, candidateDesign = design) {
        const a = sheet(),
            old = a.paintCurves.find(c => c.id === id);
        if (id && old?.version !== currentPalisadeBase()) throw new Error('This palisade changed. Reopen it first.');
        // The same pure planning path checks existing stake conflicts and
        // exact ownership, not just the new course's internal fit.
        return preparePalisade(
            a,
            old,
            { id: id ?? 'preview', anchors: candidate, profile: candidateDesign.profile, closed: closed(), shapePreset: shapeKind },
            ctx.thingsTool?.originals ?? [],
            leanOptions(),
        ).plan;
    }
    function drawBerm(plan) {
        if (!plan.bermPreview?.length) return;
        const a = sheet(), heights = plan.bermGround.heights;
        const positions = [], cells = new Set();
        for (const [k] of plan.bermPreview) {
            const i = k % a.nx, j = Math.floor(k / a.nx);
            for (const u of [i - 1, i])
                for (const v of [j - 1, j])
                    if (u >= 0 && u < a.nx - 1 && v >= 0 && v < a.ny - 1) cells.add(v * a.nx + u);
        }
        for (const k of cells)
            for (const q of [k, k + 1, k + a.nx, k + 1, k + a.nx + 1, k + a.nx])
                positions.push((q % a.nx) * SPACING, heights[q] + 0.025, a.sizeY - Math.floor(q / a.nx) * SPACING);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const color = plan.settings.berm.mode === 'fresh' ? 0xb68e60 : 0x95b568;
        group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, side: THREE.DoubleSide })));
    }
    function drawPalisade(plan) {
        const a = sheet(),
            vertices = [],
            colors = [];
        for (const p of plan.poses) {
            const z = (plan.bermGround ?? a).floorAt(p.x, p.y) + p.zOffset,
                bottom = z + p.stake.mesh_bounds_m[0][2],
                top = z + p.stake.mesh_bounds_m[1][2];
            const shade = new THREE.Color(p.stake.cap === 'pointed' ? 0xe0b17d : 0x9bbce0);
            const line = (q, h, r, k) => {
                vertices.push(q.x, h, a.sizeY - q.y, r.x, k, a.sizeY - r.y);
                colors.push(shade.r, shade.g, shade.b, shade.r, shade.g, shade.b);
            };
            if (p.leanCorners) {
                // Corners are ordered x/y/z, with Z as the low bit. Draw
                // exact transformed box edges, not an upright projection.
                for (let i = 0; i < 8; i++)
                    for (const bit of [1, 2, 4])
                        if (!(i & bit)) {
                            const q = p.leanCorners[i],
                                r = p.leanCorners[i | bit];
                            line(q, z + q.z, r, z + r.z);
                        }
                continue;
            }
            for (let i = 0; i < 4; i++) {
                const q = p.bounds[i],
                    r = p.bounds[(i + 1) % 4];
                line(q, bottom, r, bottom);
                line(q, top, r, top);
                line(q, bottom, q, top);
            }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const lines = new THREE.LineSegments(
            geometry,
            new THREE.LineBasicMaterial({ vertexColors: true, depthTest: !view.splineXray, depthWrite: false }),
        );
        lines.renderOrder = 8;
        group.add(lines);
    }
    function drawGateMarkers(gates, valid) {
        for (const g of gates) {
            const color = !valid ? 0xff6666 : g.marker.id === selectedGateId ? 0x6ef0ff : 0xf5ca61;
            // Opening markers are schematic, not a claim of frame mesh bounds.
            const c = Math.cos(g.bearing),
                s = Math.sin(g.bearing);
            const at = (x, y) => ({ x: g.x + c * x - s * y, y: g.y + s * x + c * y });
            const width = g.spec.widthOpen / 2;
            draw([at(-width, 0), at(-width, 0.45)], color);
            draw([at(width, 0), at(width, 0.45)], color);
            draw(g.terminals, color, 10);
            draw([g], color, 14);
            draw([at(0, 0), at(0, 0.8)], color);
            draw([at(-0.2, 0.55), at(0, 0.8), at(0.2, 0.55)], color);
            const grip = at(0, 0.8);
            draw([grip], color, 18);
            // The grip is on the rigid gate, but pointer deltas project from its
            // authored station rather than the displaced chord midpoint.
            targets.push({
                ...grip,
                part: 'gate',
                gateId: g.marker.id,
                center: g.spineCenter ?? { x: g.x, y: g.y },
                distance: g.marker.distance,
            });
            draw([...g.bounds, g.bounds[0]], color);
        }
    }
    // Draw the authoritative sampled lip plus a bounded set of native fall
    // columns. Keep the existing parametric path for handle/line hit testing.
    function drawFallPreview(a) {
        const command = waterfallCommand(design.profile, anchors, fallContext.revision, id, base);
        const fall = prepareWaterfall(a, command).after;
        draw(fall.lip.map(([x, y]) => ({ x, y })), 0x64e9ed);
        const t = terrainOf(a), samples = lipPoints(t, fall.lip), vertices = [];
        const stride = Math.max(1, Math.ceil(samples.length / 64));
        for (let i = 0; i < samples.length; i += stride) {
            const [p, dir, top] = samples[i];
            const points = march(t, p, dir, top, fall.height ?? 0)?.points ?? [];
            for (let j = 1; j < points.length; j++)
                for (const [x, y, z] of [points[j - 1], points[j]]) vertices.push(x, z + 0.03, a.sizeY - y);
        }
        if (vertices.length) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
            const item = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x58b7ef, depthTest: !view.splineXray, depthWrite: false }));
            item.renderOrder = 7;
            group.add(item);
        }
    }
    cedarGate.onchange = cedarGateBay.onchange = () => {
        if (!cedarDesign() || cedarGate.disabled) return;
        const value = Number(cedarGateBay.value);
        if (cedarGate.checked && (!Number.isInteger(value) || value < 0 || value > 127)) {
            say('Choose an interior Cedar gate bay, or 0 for the middle.');
            refreshDelete();
            return;
        }
        if (cedarGate.checked) design.profile.cedarGateBay = value;
        else delete design.profile.cedarGateBay;
        redraw();
        settlePalisade();
    };
    $('cedarLegacyReplace').onclick = () => {
        const old = savedRecord(id);
        if (!legacyCedarGuide || $('cedarLegacyReplace').disabled || !old || old.version !== base) return;
        const { degrees } = legacyCedarGuide;
        const start = anchors[0], end = anchors.at(-1);
        let replacement = [cornerPoint(start.x, start.y), cornerPoint(end.x, end.y)];
        let fitNote = '';
        try {
            const fit = fitCedarOpenCurve(sheet(), replacement, leanOptions().cedarPitchQualified === true, degrees);
            replacement = fit.anchors;
            if (fit.maxShift > 1e-5) fitNote = ' The far end shifts ' + fit.maxShift.toFixed(2) + ' m to fit full-length rails.';
        } catch {
            fitNote = ' Adjust or fit the new guide if the stock does not seat.';
        }
        anchors = replacement;
        design = { ...design, profile: { ...design.profile, cedarAngularTurn: degrees } };
        legacyCedarGuide = null;
        selected = 0;
        manualBarrierApply = true;
        cedarReplacementNote = 'New straight guide, not a recovery of the original. Apply replaces the whole fence; Cancel keeps the saved rails.' + fitNote;
        showProfile();
        redraw();
        if (palisadeError) view.setCurveThingSuppression?.(sheet(), []);
    };
    $('cedarRailFitEnd').onclick = () => {
        if (!cedarDesign() || $('cedarRailFitEnd').disabled) return;
        const pitchQualified = leanOptions().cedarPitchQualified === true;
        if (cedarFitCurve() || (pitchQualified && design.profile.cedarGateBay == null &&
            Math.abs(sheet().floorAt(anchors[0].x, anchors[0].y) - sheet().floorAt(anchors.at(-1).x, anchors.at(-1).y)) > 1e-6)) {
            try {
                const fit = fitCedarOpenCurve(sheet(), anchors, pitchQualified, design.profile.cedarAngularTurn);
                if (!fit.maxShift) {
                    say('This course already fits the 72-inch rails.');
                    return;
                }
                anchors = fit.anchors;
                redraw();
                settlePalisade();
                say('Cedar course fitted. Start fixed; largest anchor move ' + Math.round(100 * fit.maxShift) + ' cm.');
            } catch (err) {
                say(err.message);
            }
            return;
        }
        const [a, b] = anchors;
        const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
        if (!distance) return;
        const length = Math.max(1, Math.round(distance / CEDAR_RAIL_LENGTH)) * CEDAR_RAIL_LENGTH;
        const candidate = [cornerPoint(a.x, a.y), cornerPoint(a.x + dx * length / distance, a.y + dy * length / distance)];
        try {
            const issue = cedarRailPitchIssue(planCedarRailFence(sheet(), candidate, false, design.profile.cedarGateBay, design.profile.cedarAngularTurn), leanOptions().cedarPitchQualified === true);
            if (issue) throw new Error(issue);
            anchors = candidate;
            redraw();
            settlePalisade();
        } catch (err) {
            say(err.message);
        }
    };
    function zigzagOutline(first, second, lead = requestedAngularLead) {
        const profile = modularProfile();
        const minimumTurn = Number(zigzagTurn.value);
        if (!Number.isInteger(minimumTurn) || minimumTurn < 5 || minimumTurn > 120) throw new Error('Set a minimum turn of 5°–120°.');
        const turn = modularAngularTurn(profile, minimumTurn);
        const length = profile ? 2 * profile.span : cedarDesign() ? CEDAR_RAIL_LENGTH : 0;
        const legs = profile ? Math.floor(modularKit().maxBays / 2) : (dryStoneProfile() ? limit() : MAX_ANCHORS) - 1;
        return curveGeometry.angularFenceRun(first, second, turn, length, legs, rigidAngular() ? undefined : lead);
    }
    if (zigzagToggle) {
        function replanAngular(lead) {
            if (cedarAngular()) {
                const value = Number(zigzagTurn.value);
                if (!Number.isInteger(value) || value < 5 || value > 120) {
                    zigzagTurn.value = String(design.profile.cedarAngularTurn ?? 45);
                    throw new Error('Set a Cedar minimum turn of 5°–120°.');
                }
                design = { ...design, profile: { ...design.profile, cedarAngularTurn: value } };
                return;
            }
            if (!zigzag() || anchors.length < 2) return;
            const next = zigzagOutline(anchors[0], anchors.at(-1), lead);
            if (id) manualBarrierApply = true;
            anchors = next;
            selected = Math.min(selected, anchors.length - 1);
        }
        zigzagToggle.onchange = () => {
            if (zigzagToggle.disabled || !zigzagAvailable()) return;
            const previous = { shapeKind, anchors, design, manualBarrierApply, angularBefore };
            try {
                if (id && !cedarDesign()) manualBarrierApply = true;
                if (zigzagToggle.checked) {
                    angularBefore = { shapeKind, anchors: structuredClone(anchors) };
                    shapeKind = 'open-zigzag';
                    if (modularProfile()?.style === 'wattle') design = {
                        ...design, profile: { ...design.profile, modularBarrier: { ...modularProfile(), span: 0.6 } },
                    };
                    replanAngular();
                } else {
                    shapeKind = angularBefore?.shapeKind ?? (cedarDesign() ? 'road' : 'open-polyline');
                    if (cedarDesign()) {
                        const { cedarAngularTurn, ...profile } = design.profile;
                        design = { ...design, profile };
                    } else if (angularBefore) anchors = angularBefore.anchors;
                    angularBefore = null;
                    selected = Math.min(selected, anchors.length - 1);
                }
                redraw();
                settlePalisade();
            } catch (err) {
                ({ shapeKind, anchors, design, manualBarrierApply, angularBefore } = previous);
                refreshDelete();
                say(err.message);
            }
        };
        function changeAngularDimensions(lead) {
            if (!zigzag() || constructionLocked() || (!cedarAngular() && anchors.length < 2)) return;
            try {
                replanAngular(lead);
                redraw();
                settlePalisade();
            } catch (err) {
                refreshDelete();
                say(err.message);
            }
        }
        zigzagTurn.onchange = () => changeAngularDimensions();
        // The second canvas pointerdown generates the outline before the
        // focused number input necessarily blurs and commits its change.
        if (zigzagLead) zigzagLead.oninput = () => {
            if (zigzagLead.disabled || !zigzag() || rigidAngular() || anchors.length >= 2) return;
            const value = zigzagLead.valueAsNumber;
            if (!zigzagLead.value && !zigzagLead.validity.badInput) requestedAngularLead = undefined;
            else if (Number.isFinite(value) && value >= 0.625) requestedAngularLead = value;
        };
        if (zigzagLead) zigzagLead.onchange = () => {
            if (rigidAngular() || zigzagLead.disabled) return;
            const old = requestedAngularLead;
            requestedAngularLead = zigzagLead.value.trim() ? zigzagLead.valueAsNumber : undefined;
            if (requestedAngularLead !== undefined && (!Number.isFinite(requestedAngularLead) || requestedAngularLead < 0.625)) {
                requestedAngularLead = old;
                zigzagLead.value = old ?? '';
                say('Lead-in length must be at least 0.625 m.');
                return;
            }
            if (anchors.length < 2) return;
            try {
                replanAngular();
                redraw();
            } catch (err) {
                requestedAngularLead = old;
                zigzagLead.value = Math.round(Math.hypot(anchors[1].x-anchors[0].x, anchors[1].y-anchors[0].y)*1000)/1000;
                say(err.message);
            }
        };
    }
    function outlineFromBox(first, second) {
        if (zigzag()) return zigzagOutline(first, second);
        if (cornerModular() && shapeKind === 'circle') {
            const r = WATTLE_CIRCLE_DIAMETER / 2;
            const a = sheet();
            const x = Math.max(r, Math.min(a.sizeX - r, (first.x + second.x) / 2));
            const y = Math.max(r, Math.min(a.sizeY - r, (first.y + second.y) / 2));
            return generateShape(shapeKind, { x: x - r, y: y - r }, { x: x + r, y: y + r }, counts[shapeKind]);
        }
        if ((cedarDesign() || cornerModular()) && ['rectangle', 'square', 'open-rectangle'].includes(shapeKind)) {
            const unit = cornerModular() ? modularProfile().span : CEDAR_RAIL_LENGTH;
            const min = cornerModular() && modularProfile().style !== 'crib' ? 2 : 1;
            const snap = difference => Math.sign(difference) * Math.max(min, Math.round(Math.abs(difference) / unit)) * unit;
            second = { x: first.x + snap(second.x - first.x), y: first.y + snap(second.y - first.y) };
        }
        if (dryStoneProfile() && ['rectangle','open-rectangle'].includes(shapeKind) && $('dryStoneAspect').checked) {
            const dx=second.x-first.x, dy=second.y-first.y, side=Math.min(Math.abs(dx),Math.abs(dy));
            second={x:first.x+Math.sign(dx)*side,y:first.y+Math.sign(dy)*side};
        }
        if (dryStoneProfile() && Number(counts[shapeKind]) > limit()) throw new Error(`Maximum ${limit()} anchors for dry-stone walls.`);
        const outline = generateShape(shapeKind, first, second, counts[shapeKind]);
        return regularModular() ? fitRegularStockPolygon(modularProfile(), outline) : outline;
    }
    function snapModularAnchor(index, point) {
        anchors[index] = snapModularEnd(modularProfile(), anchors[1 - index], point);
    }
    function updateModularHeight(exposedHeightIn) {
        if (!modularProfile()?.style.startsWith('wattle') || pending || drag) return;
        const { style, span } = modularProfile();
        design.profile.modularBarrier = { style, span, ...(exposedHeightIn === undefined ? {} : { exposedHeightIn }) };
        redraw();
    }
    $('modularHeight').oninput = () => updateModularHeight(Number($('modularHeight').value));
    $('modularHeight').onchange = () => settlePalisade();
    $('modularHeightReset').onclick = () => {
        updateModularHeight(undefined);
        settlePalisade();
    };
    $('modularCatwalk').onchange = () => {
        if (!tiedConstruction() || $('modularCatwalk').disabled || pending || drag) return;
        design.profile.modularBarrier = { ...modularProfile(), catwalk: $('modularCatwalk').checked || undefined };
        redraw();
        settlePalisade();
    };
    $('modularSpan').onchange = () => {
        if (!modularProfile() || pending || drag) return;
        design.profile.modularBarrier = { ...modularProfile(), span: Number($('modularSpan').value) };
        if (anchors.length === 2) snapModularAnchor(1, anchors[1]);
        redraw();
        settlePalisade();
    };
    function startModularBends() {
        if (id || !canBendModular() || shapeKind !== 'road' || modularProfile().catwalk) return false;
        shapeKind = 'open-polyline';
        if (modularProfile().style === 'wattle' && modularProfile().span !== 0.6) {
            design.profile.modularBarrier = { ...modularProfile(), span: 0.6 };
            if (anchors.length === 2) snapModularAnchor(1, anchors[1]);
            say('Bends use the qualified 60 cm Wattle bays.');
        }
        anchors = anchors.map(p => cornerPoint(p.x,p.y));
        return true;
    }
    modularBend.onclick = () => {
        if (!modularBend.disabled && startModularBends()) redraw();
    };
    function drawModularPreview(area, plan) {
        const outlines = [], panels = [];
        const [a, b] = anchors;
        const z = area.floorAt(a.x, a.y) + 0.02;
        const points = plan.stations ?? Array.from({ length: plan.count + 1 }, (_, i) => ({
            x: a.x + (b.x - a.x) * i / plan.count, y: a.y + (b.y - a.y) * i / plan.count,
        }));
        const vertex = (p, height) => [p.x, z + height, area.sizeY - p.y];
        for (let i = 1; i < points.length; i++) {
            const first = points[i - 1], last = points[i];
            const dx = last.x - first.x, dy = last.y - first.y;
            const width = modularKit().halfWidth / Math.hypot(dx, dy);
            const corners = [
                { x: first.x + dy * width, y: first.y - dx * width },
                { x: last.x + dy * width, y: last.y - dx * width },
                { x: last.x - dy * width, y: last.y + dx * width },
                { x: first.x - dy * width, y: first.y + dx * width },
            ];
            const base = corners.map(p => vertex(p, 0)), top = corners.map(p => vertex(p, plan.height));
            for (let j = 0; j < 4; j++) {
                const next = (j + 1) % 4;
                outlines.push(...base[j], ...base[next], ...top[j], ...top[next], ...base[j], ...top[j]);
            }
            panels.push(...top[0], ...top[1], ...top[2], ...top[0], ...top[2], ...top[3],
                ...base[0], ...base[1], ...top[1], ...base[0], ...top[1], ...top[0]);
            if (plan.decks) {
                const depth = TIED_CATWALK.depth / Math.hypot(dx, dy);
                const a = vertex(first, TIED_CATWALK.deck), b = vertex(last, TIED_CATWALK.deck);
                const c = vertex({ x: last.x - dy * depth, y: last.y + dx * depth }, TIED_CATWALK.deck);
                const d = vertex({ x: first.x - dy * depth, y: first.y + dx * depth }, TIED_CATWALK.deck);
                panels.push(...a, ...b, ...c, ...a, ...c, ...d);
                outlines.push(...a, ...d, ...d, ...c, ...c, ...b);
            }
        }
        const fill = new THREE.BufferGeometry();
        fill.setAttribute('position', new THREE.Float32BufferAttribute(panels, 3));
        group.add(new THREE.Mesh(fill, new THREE.MeshBasicMaterial({
            color: 0xcd9c59, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false,
        })));
        const edges = new THREE.BufferGeometry();
        edges.setAttribute('position', new THREE.Float32BufferAttribute(outlines, 3));
        group.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xf4c582, depthTest: !view.splineXray, depthWrite: false })));
    }
    function drawCedarPreview(area, plan) {
        const vertices = [];
        for (const { x, y, z } of plan.posts) vertices.push(x, z, area.sizeY - y, x, z + CEDAR_POST_HEIGHT, area.sizeY - y);
        for (const { x, y, z, bearing, pitch } of plan.rails) {
            const run = CEDAR_RAIL_LENGTH * Math.cos(pitch);
            vertices.push(x, z, area.sizeY - y, x + run * Math.cos(bearing), z + CEDAR_RAIL_LENGTH * Math.sin(pitch),
                area.sizeY - y - run * Math.sin(bearing));
        }
        if (plan.gate) {
            const [first, last] = plan.gate.terminals;
            for (const { x, y, z } of [first, last]) vertices.push(x, z, area.sizeY - y, x, z + CEDAR_POST_HEIGHT, area.sizeY - y);
            const { x, y, z, bearing } = plan.gate.hinge;
            for (const height of [0.30, 0.65, 1.04])
                vertices.push(x, z + height, area.sizeY - y, x + CEDAR_GATE.reach * Math.cos(bearing), z + height,
                    area.sizeY - y - CEDAR_GATE.reach * Math.sin(bearing));
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xf4c582, depthTest: !view.splineXray })));
    }
    function showCedarPlacementBlock(reason) {
        const status = $('cedarPlacementBlock');
        if (!status) return;
        if (status.textContent !== reason) status.textContent = reason;
        status.hidden = !reason;
    }
    function drawDryStoneGateMarker(area, dirty) {
        const profile = dryStoneProfile(), features=attachedWallFeatures(profile);
        if (!features.length || anchors.length<minimum()) return;
        let guide;try{guide=dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius);}catch{return;}
        let plan;
        try{plan=dryStoneFeaturePlacement(area,{anchors,closed:closed(),shapePreset:shapeKind,profile:{dryStone:profile}});}catch{}
        for(const f of features){
            const gesture=drag?.part==='dry-stone-gate'&&drag.featureId===f.id?drag:null;
            const fraction=gesture?.fraction??f.fraction,centre=guide.at(fraction*guide.length);
            const color=!plan||gesture?.error?0xff6666:f.id===selectedWallFeatureId?0xf5ca61:0xffe9ac;
            const p=plan?.features.find(p=>p.id===f.id);
            if(dirty&&p){
                const c=Math.cos(p.bearing),s=Math.sin(p.bearing),at=(x,y)=>({x:p.centre.x+c*x-s*y,y:p.centre.y+s*x+c*y});
                const [x0,y0,x1,y1]=wallAccessory(p.choice).bounds;
                draw(p.gap,color,10);draw([at(x0,y0),at(x1,y0),at(x1,y1),at(x0,y1),at(x0,y0)],color);
            }
            draw([centre],color,16);targets.push({...centre,part:'dry-stone-gate',featureId:f.id});
        }
    }
    function removeStubDraftMesh() {
        if (!stubDraftMesh) return;
        stubDraftMesh.removeFromParent();
        stubDraftMesh.geometry.dispose();
        stubDraftMesh.material.dispose();
        stubDraftMesh=null;
    }
    function junctionDraftStub(checkNearby) {
        const d=loopBreakDraft, host=savedRecord(id);
        return d.spline ? planDryStoneSplineJunction(sheet(),host,d.fraction,d.stubId,{bearing:d.stubBearing,length:d.stubLength,checkNearby}) :
            planDryStoneTStub(sheet(),host,stubSplit,anchors,d.stubId,checkNearby,d.stubBearing,d.stubLength);
    }
    function stubDirectionPoints() {
        if (loopBreakDraft?.stubId) try {
            return junctionDraftStub(false).anchors;
        } catch { return null; }
        return dryStoneProfile() && id && anchors.length===2 && savedRecord(id)?.junctionStubOf ? anchors : null;
    }
    function showStubDraftMesh() {
        removeStubDraftMesh();
        if (!loopBreakDraft?.stubId || (wallIncludesStub && wallSignature===draftSignature())) return;
        const points=stubDirectionPoints();
        if (!points) return;
        const [a,b]=points, x=(a.x+b.x)/2,y=(a.y+b.y)/2;
        const height=dryStoneProfile().exposedHeightFt*.3048;
        stubDraftMesh=new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(b.x-a.x,b.y-a.y),height,.55),
            new THREE.MeshBasicMaterial({color:0xc5a778,transparent:true,opacity:.8,depthWrite:false}));
        stubDraftMesh.position.set(x,sheet().heightAt(x,y)+height/2,sheet().sizeY-y);
        stubDraftMesh.rotation.y=Math.atan2(b.y-a.y,b.x-a.x);
        view.scene.add(stubDraftMesh);
    }
    function redraw(gateDrop = null) {
        reviewBox.replaceChildren();
        roundedBreakError = '';
        if (roundedBreak && !splitEndsCoincident()) {
            try {
                if (dryStoneProfile().cornerRadius !== roundedBreak.profile.dryStone.cornerRadius) throw new Error('Apply the loop break before changing its corner radius.');
                const rebased = resolveRoundedBreakProfile(roundedBreak,anchors);
                design.profile.dryStone = withWallFeatures(dryStoneProfile(),attachedWallFeatures(rebased));
            } catch (error) { roundedBreakError = error.message; }
        }
        clearPreview(false);
        showStubDraftMesh();
        refreshDelete();
        if (dryStoneProfile()) {
            fitDryStone(sheet(), gateDrop);
            const coverId = pendingWallId ?? id;
            ctx.selectSavedWall?.(coverId,Boolean(coverId&&wallMesh));
            retainSavedWall();
        }else ctx.selectSavedWall?.(null,false);
        if (legacyCedarGuide) {
            const area = sheet();
            view.setCurveThingSuppression?.(area, []);
            // The fitted post positions are not editable guide handles, but the
            // selected stock needs the same unmistakable visual feedback.
            const savedStock = cedarSavedStockLines(area, savedRecord(id), view.showsThing?.bind(view));
            const translation = drag?.part === 'legacy-cedar' ? drag.preview : null;
            const stock = translation ? savedStock.map(s=>({...s,points:s.points.map(p=>({
                x:p.x+translation.dx,y:p.y+translation.dy,height:p.height+translation.dz,
            }))})) : savedStock;
            if (stock.length) {
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.Float32BufferAttribute(stock.flatMap(
                    ({ points }) => points.flatMap(({ x, y, height }) => [x, height, area.sizeY - y]),
                ), 3));
                const highlight = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
                    color: 0xffdc75, depthTest: !view.splineXray, depthWrite: false,
                }));
                highlight.name = 'Selected Cedar stock';
                highlight.renderOrder = 8;
                group.add(highlight);
                view.scene.add(group);
            }
            $('cedarRailStatus').textContent = 'Selected · ' + legacyCedarGuide.posts + ' saved posts · placement only';
            showCedarPlacementBlock(drag?.part === 'legacy-cedar' ? drag.error ?? '' : '');
            return;
        }
        if (!anchors.length) {
            showCedarPlacementBlock('');
            if (modularProfile()) $('modularBarrierStatus').textContent = 'Drag a straight run on level ground.';
            if (cedarDesign()) $('cedarRailStatus').textContent = 'Place the spline anchors to check fit.';
            view.clearCurveFillPreview?.();
            if (monolithMode()) monolithStatus.textContent = closed() ? 'Click two opposite corners for a shape preset, or draw a freeform outline.' : 'Click at least two points to draw the spline.';
            return;
        }
        const a = sheet();
        const spacing = Math.max(0.625, (anchors.length * Math.hypot(a.sizeX, a.sizeY) * 9) / 16000);
        let valid = true;
        if (closed() && anchors.length >= 3) {
            try {
                path = filledOutline(a, anchors);
                const samples = design || monolithMode()
                    ? null
                    : fill()
                      ? filledSamples(a, anchors, path)
                      : roadSamples(a, anchors, radius, +ctx.strengthIn.value, true);
                if (samples && (!id || draftSignature() !== loadedDraft)) {
                    // Existing manual clips remain protected during ordinary Apply.
                    const old = a.paintCurves.find(c => c.id === id);
                    for (const [start, count, under] of old?.runs ?? [])
                        if (under < 0) for (let k = start; k < start + count; k++) samples.delete(k);
                    view.setCurveFillPreview?.(samples, ctx.paintTexture());
                } else if (!design) view.clearCurveFillPreview?.();
            } catch (err) {
                valid = false;
                view.clearCurveFillPreview?.();
                say(err.message);
            }
        }
        if (!design && (!closed() || anchors.length < 3)) view.clearCurveFillPreview?.();
        const dirty = !id || draftSignature() !== (observedOwnFlight() ? auto.flight.intent.signature : loadedDraft);
        let suppressed = [];
        if (dryStoneProfile() && dirty) {
            // The saved native models return on cancel; the draft gate and its
            // masonry are committed together only by Apply.
            const record=savedRecord(id);
            suppressed = record ? a.groups.filter(g=>wallFeatureGroupIds(record).includes(g.id)).flatMap(g=>g.members.map(key=>Number(key.slice(6)))) : [];
        }
        if (modularProfile()) {
            const status = $('modularBarrierStatus');
            status.textContent = splineWattle() ? 'Place two or more spline points on level ground.' : 'Drag a straight run on level ground.';
            if (anchors.length >= minimum()) {
                try {
                    const plan = planModularBarrier(a, modularRecord());
                    if (dirty) {
                        drawModularPreview(a, plan);
                        suppressed = savedRecord(id)?.generation?.members.map(t => t.id) ?? [];
                    }
                    status.textContent = zigzag() ? plan.count + ' bays · actual turn ' + curveGeometry.angularFenceTurn(anchors) + '°'
                        : shapeKind === 'circle'
                        ? '36 bays · fixed ' + WATTLE_CIRCLE_DIAMETER.toFixed(2) + ' m diameter'
                        : plan.count + ' bays · ' + (plan.count * modularProfile().span).toFixed(2) + ' m' +
                            (angular() && plan.turns?.some(Boolean)
                                ? ' · turns ' + plan.turns.filter(Boolean).map(deg => (deg > 0 ? '+' : '−') + Math.abs(deg) + '°').join(', ')
                                : '');
                } catch (err) {
                    status.textContent = palisadeError = err.message;
                    valid = false;
                }
            }
        }
        if (cedarDesign()) {
            const status = $('cedarRailStatus');
            status.textContent = 'Place the spline anchors to check fit.';
            if (anchors.length >= minimum()) {
                try {
                    const plan = planCedarRailFence(a, anchors, closed(), design.profile.cedarGateBay, design.profile.cedarAngularTurn);
                    if (dirty) {
                        drawCedarPreview(a, plan);
                        if (id) suppressed = savedRecord(id)?.generation?.members.map(t => t.id) ?? [];
                    }
                    status.textContent = plan.posts.length + ' posts · ' + plan.rails.length + ' rails' +
                        (plan.gate ? ' · native gate on bay ' + plan.gate.bay : '') +
                        (plan.terminalAdjustment?.distance > 0.001 ? ' · Last post fitted ' + Math.round(100 * plan.terminalAdjustment.distance) + ' cm from the guide end' : '') +
                        (cedarAngular() ? ' · Drag the spline handles to refine the guide. Drag a fence piece to move the run. Saved edits update automatically.' : '');
                    palisadeError = cedarRailPitchIssue(plan, leanOptions().cedarPitchQualified === true);
                    if (!palisadeError && plan.rails.some(rail => Math.abs(rail.pitch) * 180000 / Math.PI >= 0.5))
                        status.textContent += ' · Inclined rails: visual fit only; in-game collision not qualified.';
                    if (palisadeError) valid = false;
                } catch (err) {
                    status.textContent = palisadeError = err.message;
                    valid = false;
                }
            }
        }
        showCedarPlacementBlock(cedarDesign() ? palisadeError : '');
        if (monolithMode() && anchors.length >= minimum()) {
            try {
                const plan = monolithCirclePlan(a, monolithOptions());
                if (dirty) {
                    drawStonePreview(plan.stones, monolithUpright.value);
                    if (id) suppressed = a.paintCurves.find(c => c.id === id)?.generation?.members.map(t => t.id) ?? [];
                }
                const altars = plan.altar ? 1 : 0;
                const raised = (plan.lintelFit ?? []).filter(f => f.state === 'raised').length;
                const down = (plan.lintels ?? 0) - raised;
                const fit = (plan.lintelFit ?? []).flatMap(({ angle, unsupported, clearance, chasm, outer, state }, i) =>
                    state === 'raised' && ((!outer && angle) || unsupported || chasm || clearance < 2)
                        ? [(outer ? 'Outer bay ' + (i - 4) : 'Arch ' + (i + 1)) + ': ' + Math.abs(angle).toFixed(1) + '° tilt, ' + clearance.toFixed(2) +
                            ' m sampled clearance' + (unsupported ? ', lintel misses a seat' : '') + (chasm ? ', chasm beneath' : '')]
                        : []);
                const fitNote = fit.length ? ' · Lintel fit: ' + fit.join(' · ') + '.' : '';
                monolithStatus.textContent = plan.template
                    ? plan.template + ' · ' + (plan.stones.length - plan.leaning - plan.fallen - altars - plan.lintels) + ' upright · ' +
                      plan.leaning + ' leaning · ' + plan.fallen + ' fallen' + (altars ? ' · altar slab' : '') + fitNote +
                      (plan.lintels ? ' · ' + raised + ' raised lintels · ' + down + ' downed' +
                          (monolithScale !== 1 ? ' · Native export requires 100% stone scale' : '') : '')
                    : plan.stones.length + ' stones · ' + plan.gap.toFixed(2) + ' m nominal clear gap' +
                      (stoneBarrier() && plan.spacingVariance + 0.005 < monolithSpacingVariance
                          ? ' · Spacing variance limited to ' + plan.spacingVariance.toFixed(2) + ' in by clearance' : '') +
                      (plan.leaning || plan.fallen ? ' · ' + plan.leaning + ' leaning · ' + plan.fallen + ' fallen' : '');
            } catch (err) {
                monolithStatus.textContent = palisadeError = err.message;
                valid = false;
            }
        }
        if (
            design &&
            anchors.length >= minimum() &&
            valid &&
            (designMaterial() !== null || sectionDesign() || design.profile.cliffGeometry || design.profile.levelGround) &&
            dirty
        ) {
            try {
                const old = a.paintCurves.find(c => c.id === id);
                // The random ID belongs to this draft, not to a redraw. Keep
                // the same roughness seed when the command is submitted.
                if (!id && !draftId) draftId = crypto.randomUUID();
                const plan = prepareAuthoringGeneration(a, old, {
                    id: id ?? draftId,
                    featureKind: design.featureKind,
                    profile: design.profile,
                    anchors,
                    ...(fill() ? { fill: true } : closed() ? { closed: true } : {}),
                });
                if (designMaterial() !== null) view.setCurveFillPreview?.(plan.paintSamples, designMaterial());
                else view.clearCurveFillPreview?.();
                if (sectionDesign() || design.profile.cliffGeometry || design.profile.levelGround) {
                    profileReach = plan.profileReach ?? null;
                    drawBedPreview(plan.record?.generation?.heights);
                }
            } catch (err) {
                valid = false;
                view.clearCurveFillPreview?.();
                say(err.message);
            }
        } else if (design) {
            view.clearCurveFillPreview?.();
            if (lakeDesign() && !dirty && anchors.length >= minimum() && valid) {
                try {
                    profileReach = lakeDepthPlan(a, { anchors, profile: design.profile }).reach;
                } catch {
                    // An already-saved curve remains inspectable even if its
                    // geometry no longer fits the current generation limits.
                }
            }
        }
        if (woodenDesign() && anchors.length >= minimum()) {
            try {
                guardDraftFit();
                if (!valid) throw new Error('Invalid palisade outline');
                const plan = palisadePlan();
                if (dirty) {
                    drawBerm(plan);
                    drawPalisade(plan);
                }
                drawGateMarkers(plan.gates, true);
                if (dirty && id) suppressed = a.paintCurves.find(c => c.id === id)?.generation?.members.map(t => t.id) ?? [];
                $('palisadeFit').textContent =
                    plan.poses.length +
                    ' stakes · ' +
                    plan.gates.length +
                    ' gates · ' +
                    plan.length.toFixed(2) +
                    ' m · ' +
                    (plan.measured ? 'measured 90° stock' : (plan.settings.gapCm ?? -2.5) > 0 ? 'intentional openings' : 'fit checked') +
                    (plan.endpointOverhang > 0.0001 ? ' · end overhang ' + (100 * plan.endpointOverhang).toFixed(1) + ' cm' : '') +
                    (Math.abs(plan.seamAdjustment) > 0.0001 ? ' · seam adjustment ' + (100 * plan.seamAdjustment).toFixed(1) + ' cm' : '') +
                    '. ' +
                    (plan.spacingAdjustment > 0.0001
                        ? 'Spacing adjusted by up to ' + (100 * plan.spacingAdjustment).toFixed(2) + ' cm to fit the gate. '
                        : '') +
                    (plan.spacingSequenceOffset ? 'Repeatable stake sequence shifted to fit the gate. ' : '') +
                    (plan.settings.berm ? plan.settings.berm.height + ' m berm · ' + plan.settings.berm.width + ' m wide. ' : '') +
                    (plan.imperfectionStatus ? plan.imperfectionStatus + ' ' : '') +
                    (palisadeNoticeSignature === draftSignature() && palisadeDragNotice ? palisadeDragNotice + ' ' : '') +
                    (auto.failure
                        ? 'Auto-apply paused: ' + auto.failure
                        : auto.awaiting
                          ? 'Applying…'
                          : !id
                            ? 'Ready to Apply.'
                            : dirty
                              ? 'Preview · applies on release.'
                              : 'Saved.');
            } catch (err) {
                palisadeError = err.message;
                if (dirty) say('Palisade placement rejected: ' + err.message);
                $('palisadeFit').textContent =
                    err.message + (palisadeNoticeSignature === draftSignature() && palisadeDragNotice ? ' · ' + palisadeDragNotice : '');
                // Even an unfit run retains visible, red marker positions.
                try {
                    drawGateMarkers(gateMarkerPositions(a, gateDraft()), false);
                } catch {
                    /* invalid course already reported */
                }
                valid = false;
            }
        } else if (palisadeDesign()) $('palisadeFit').textContent = 'Place the spline anchors to check fit.';
        view.setCurveThingSuppression?.(a, suppressed);
        if (waterfallDesign() && anchors.length >= minimum() && !pending) {
            try {
                drawFallPreview(a);
            } catch (err) {
                valid = false;
                say(err.message);
            }
        }
        renderWaterSection();
        if (!path.length) {
            try {
                path = modularArcStations(modularProfile(), anchors)?.map((point, i) => ({ ...point, segment: 0, t: i })) ??
                    sampleCurve(anchors, spacing, a, closed() && anchors.length >= 3);
            } catch (err) {
                valid = false;
                say(err.message);
                path = [];
            }
        }
        if(dryStoneProfile()&&anchors.length>=minimum()){
            try {
                const profile = dryStoneProfile();
                path=dryStonePath(anchors,closed(),shapeKind,profile.cornerRadius).samples;
            } catch(error) { valid=false;say(error.message); }
        }
        if (path.length > 1) draw(path, valid ? (featureColors[design?.featureKind] ?? 0x64e9ed) : 0xff6666);
        targets.push(...anchors.map((p, index) => ({ ...p, index, part: 'anchor' })));
        draw(anchors, 0xfdf7de, 9);
        if (anchors.length > 1 && selected >= 0) {
            const p = anchors[selected],
                h = handles(anchors, selected, closed() && anchors.length >= 3);
            for (const part of dryStoneProfile() || discreteHandles() ? [] : ['incoming', 'outgoing']) {
                if (!closed() && (part === 'incoming' ? !selected : selected === anchors.length - 1)) continue;
                const end = h[part];
                draw([p, end], 0xffb74a);
                draw([end], 0xffb74a, 8);
                targets.push({ x: end.x, y: end.y, index: selected, part });
            }
            draw([p], 0x64e9ed, 10);
        }
        // Draw last so the gate centre stays visible even at a zoom where a
        // wall node and the marker overlap. It is also a hit target on a clean saved wall.
        drawDryStoneGateMarker(a, dirty);
        if(dryStoneProfile())drawJoinReview(a);
        if (splitEndsCoincident()) {
            draw([anchors[0]],0x64e9ed,15);
            targets.push({...anchors[0],part:'t-cut-join'});
        }
        const branch=stubDirectionPoints();
        if (branch) {
            const [root,tip]=branch, direction=Math.atan2(tip.y-root.y,tip.x-root.x);
            const wing=(angle)=>({x:tip.x-.36*Math.cos(direction+angle),y:tip.y-.36*Math.sin(direction+angle)});
            const color=0xe8a1ff;
            draw(branch,color);
            draw([wing(.55),tip,wing(-.55)],color);
            draw([tip],color,15);
            targets.push({...tip,part:'t-stub-direction'});
        }
        if (cullPreview) draw(cullPreview.result.removed.map(index => anchors[index]), 0xffb74a, 14);
        if (dryStoneProfile() && view.addWallEditGuides) view.addWallEditGuides(group);
        else view.scene.add(group);
        if (palisadeDesign()) refreshDelete();
    }
    function refreshList() {
        listed = sheet().paintCurves;
        list.replaceChildren(el('option', { value: '', textContent: ctx.tool() === 'select' ? 'Choose a curve' : 'New curve' }));
        if (drawMode() === 'waterfall') {
            if (waterfallLayersWritable(stateOf(sheet()).layers))
                for (const c of waterfallDraftRecords(sheet())) list.append(el('option', { value: c.id, textContent: c.name }));
            list.value = id || '';
            return;
        }
        for (const [i, c] of listed.entries()) {
            const l = curveLayer(sheet(), c);
            if (!l.visible || l.locked) continue;
            if (drawMode() === 'shape' && (c.authoringOnly || !(c.closed || c.fill))) continue;
            const category = curveDrawKind(c);
            const legacyRoad = drawMode() === 'road' && !c.authoringOnly && !c.closed && !c.fill;
            if (drawMode() && drawMode() !== 'shape' && !legacyRoad && (!c.authoringOnly || category !== drawMode())) continue;
            const label =
                c.name ||
                (c.authoringOnly ? (c.profile?.dryStone ? 'Dry-stone field wall' : MODULAR_BARRIERS[c.profile?.modularBarrier?.style]?.label ?? (c.profile?.cedarRail ? 'Cedar rail fence' : c.profile?.monolith?.barrier ? 'Stone palisade' :
                    drawChoice(category)?.label ?? category)) + ' ' + (i + 1) : '') ||
                `${c.fill ? 'Shape' : c.closed ? 'Outline' : 'Road'} ${i + 1}`;
            list.append(
                el('option', {
                    value: c.id,
                    textContent: c.profile?.dryStone ? label : c.authoringOnly ? `${label} · ${c.generation ? 'generated' : 'design only'}` : `${label} · ${c.texture}`,
                }),
            );
        }
        list.value = id || '';
    }
    // A generated preset can create several nodes with one click. Save the previous
    // outline, not just its length, so Escape reverses exactly that placement.
    const placementPresses = [];
    function recordPlacement(preset = false) {
        if (!id) placementPresses.push({
            anchors: preset ? structuredClone(anchors) : null, selected, shapeKind,
            waterLevel: waterDesign() ? design.profile.waterLevel : undefined,
        });
    }
    function undoPlacement() {
        if (id || !placementPresses.length) return false;
        const before = placementPresses.pop();
        anchors = before.anchors ?? anchors.slice(0, -1);
        ({ selected, shapeKind } = before);
        selected = Math.min(selected, anchors.length - 1);
        if (before.waterLevel === null && waterDesign()) {
            design = { ...design, profile: { ...design.profile, waterLevel: null } };
            showProfile();
        }
        drag = null;
        clearGhost();
        fitDraft();
        redraw();
        say(anchors.length ? 'Last point removed. Keep drawing, or Apply when ready.' : 'Last point removed. Click to start again.');
        return true;
    }

    function clear() {
        straightBayArmed=straightBayDrag=false;
        straightBayHover=null;
        placementPresses.length = 0;
        ctx.notifyPlacement?.();
        armedWallFeature = '';
        armedWallFeatureId = selectedWallFeatureId = featureListSignature = '';
        stubMirrored=false;stubHover=null;stubApproach=null;
        loopBreakDraft=false; stubSplit=null; removeStubDraftMesh();
        roundedBreak=null; roundedBreakError='';
        draggedWallFitting='';
        wallShapePhase='';
        stationDraft = false;
        ctx.hideWallFeaturePreview?.();
        if (canvas.style?.cursor === 'crosshair') canvas.style.cursor = '';
        legacyCedarGuide = null;
        cedarReplacementNote = '';
        progress.clear();
        autoProgress = null;
        showCedarPlacementBlock('');
        cullPreview = null;
        precisionDraft = undefined;
        endInsertion();
        extendFrom = null;
        auto.reset();
        clearPreview();
        removeWallMesh();
        clearDryStone();
        ctx.selectSavedWall?.(null,false);
        anchors = [];
        design = null;
        constructionPreferences = new Map();
        manualBarrierApply = false;
        angularBefore = null;
        requestedAngularLead = undefined;
        fallContext = null;
        selectedGateId = '';
        palisadeDragNotice = palisadeNoticeSignature = palisadeFitFailure = '';
        palisadeGateReference = null;
        if (gateDistance) gateDistance.value = '';
        if (gateBerm) gateBerm.value = 'on';
        selected = -1;
        shapeKind = 'road';
        if (placeableDraw(drawMode())) placeableStyle.value = drawMode() === 'structure' ? 'stone' : 'wood';
        monolithTemplate.value = '';
        if (!monolithUpright.value) monolithUpright.value = defaultMonolithRef;
        monolithScale = monolithLayoutScale = 1;
        monolithScaleInput.value = '100';
        monolithLinkScale.checked = false;
        filledShape = true;
        moving = false;
        pendingWallId = null;
        id = base = drag = pending = loadedDraft = draftId = retry = null;
        list.value = '';
        refreshDelete();
    }
    // Explicit completion differs from an internal reset (tool/map switch).
    function finishDraw() {
        mode(false);
        ctx.onDrawExit?.();
    }
    function mode(on) {
        clear();
        enabled = on;
        button.setAttribute('aria-pressed', String(on));
        button.classList.toggle('active', on);
        tools.hidden = !on;
        if (on) {
            paneShade.set(true);
            resetWallBoxes();
            refreshList();
            radius = Math.min(50, +ctx.sizeIn.value);
            showWidth();
            const catalog = new Map(ctx.library.catalog.map(t => [t.id, t.name]));
            for (const tex of sheet().palette) if (!catalog.has(tex)) catalog.set(tex, tex);
            material.replaceChildren(...Array.from(catalog, ([value, name]) => el('option', { value, textContent: name })));
            drawMaterial.replaceChildren(
                el('option', { value: '', textContent: 'No paint' }),
                ...Array.from(catalog, ([value, name]) => el('option', { value, textContent: name })),
            );
            selectMaterial(ctx.paintTexture());
        }
        refreshDelete();
    }
    function rememberShapeWidth() {
        if (drawMode() !== 'shape' || design) return;
        shapePrefs.radius = radius;
        shapePrefs.strength = +ctx.strengthIn.value;
    }
    function restoreShapePreferences() {
        shapeKind = shapePrefs.kind;
        filledShape = shapePrefs.filled;
        if (shapePrefs.radius !== null) {
            radius = shapePrefs.radius;
            ctx.sizeIn.value = radius;
            ctx.strengthIn.value = shapePrefs.strength;
            ctx.sizeIn.oninput();
        }
        showWidth();
    }
    function showWidth() {
        const diameter = 2 * paintRadius(1, +ctx.strengthIn.value);
        width.min = diameter * 0.5;
        width.max = diameter * 50;
        width.value = +(diameter * radius).toFixed(4);
        refreshDelete();
    }
    function selectMaterial(tex) {
        if (!enabled) return;
        if (!Array.from(material.children).some(o => o.value === tex)) material.append(el('option', { value: tex, textContent: tex }));
        material.value = tex;
        if (closed() && anchors.length >= 3) redraw();
        else refreshDelete();
    }
    material.onchange = () => {
        ctx.selectTexture(material.value);
        if (closed() && anchors.length >= 3) redraw();
        else refreshDelete();
    };
    width.onchange = () => {
        const diameter = 2 * paintRadius(1, +ctx.strengthIn.value);
        if (width.value && Number.isFinite(+width.value)) radius = Math.min(50, Math.max(0.5, +width.value / diameter));
        ctx.sizeIn.value = radius;
        ctx.sizeIn.oninput();
        rememberShapeWidth();
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    };
    ctx.sizeIn.addEventListener('input', () => {
        if (design) return;
        radius = Math.min(50, +ctx.sizeIn.value);
        rememberShapeWidth();
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    });
    ctx.strengthIn.addEventListener('input', () => {
        if (design) return;
        rememberShapeWidth();
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    });
    $('paintCurveApply').onclick = commit;
    $('paintCurveCancel').onclick = () => {
        if (!pending && !auto.awaiting) {
            if (cancelWallFeature()) return;
            if (dryStoneProfile() && id && savedRecord(id)) { load(savedRecord(id)); return; }
            if (drawMode()) finishDraw();
            else if (design) mode(false);
            else clear();
        }
    };
    $('paintCurveClose').onclick = () => {
        if (!pending && !auto.awaiting) {
            if ((drawMode() || dryStoneProfile()) && hasDraft()) say('Apply or cancel the current Draw draft before closing.');
            else if (drawMode()) finishDraw();
            else mode(false);
        }
    };
    countInput.oninput = () => {
        if (countInput.disabled || !generated()) {
            refreshCount();
            return;
        }
        counts[shapeKind] = countInput.value;
        refreshCount();
    };
    countInput.onchange = countInput.oninput;
    kind.onchange = () => {
        if (!kind.disabled && kind.value === (openShape() ? 'open-polyline' : 'freeform') && generated() && anchors.length >= minimum() && (!dryStoneProfile() || openShape())) {
            shapeKind = kind.value;
            redraw();
            settlePalisade();
            return;
        }
        if (modularProfile()?.catwalk && kind.value !== 'road') {
            say('Turn off the straight-only catwalk to choose a different shape.');
            refreshDelete();
            return;
        }
        if (id || pending || anchors.length) {
            if (anchors.length && !id) say('Apply or cancel the current outline before changing its starting shape.');
            refreshDelete();
            return;
        }
        const next = kind.value;
        if (
            (dryStoneProfile() && !DRY_STONE_SHAPES.some(([shape]) => shape === next)) ||
            (!['road', 'freeform', 'open-polyline', WATTLE_SPLINE].includes(next) && !preset(next)) ||
            (curveGeometry.isOpenBarrierShape(next) && (!palisadeDesign() || modularProfile() && !modularCornerShape(modularProfile(), next) || monolithMode() && !stoneBarrier())) ||
            ((drawMode() === 'shape' || lakeDesign()) && next === 'road') ||
            (design && !terrainDesign() && !lakeDesign() && !palisadeDesign() && next !== 'road')
        ) {
            refreshDelete();
            return;
        }
        const previousDesign = design;
        // Shape changes reset the draft UI, not the selected Menhir barrier.
        const previousStone = stoneBarrier() ? monolithProfile() : null;
        const savedConstruction = constructionPreferences;
        clear();
        constructionPreferences = savedConstruction;
        design = previousDesign;
        if (previousStone) showMonolithProfile(previousStone);
        shapeKind = next;
        if (cedarDesign() && !cedarAngular() && design.profile.cedarAngularTurn != null) {
            const { cedarAngularTurn, ...profile } = design.profile;
            design = { ...design, profile };
        }
        if (cornerModular()) design.profile.modularBarrier = { ...modularProfile(), span: modularFit(modularProfile().span) };
        if (next === 'road') monolithTemplate.value = '';
        if (design) showProfile();
        if (drawMode() === 'shape') {
            shapePrefs.kind = next;
            filledShape = shapePrefs.filled;
        }
        refreshDelete();
    };
    fillInput.onchange = () => {
        if (
            !closed() ||
            palisadeDesign() ||
            lakeDesign() ||
            id ||
            pending ||
            drag ||
            inserting ||
            ctx.readOnly?.() ||
            (ctx.connected && !ctx.connected())
        ) {
            refreshDelete();
            return;
        }
        filledShape = fillInput.checked;
        if (drawMode() === 'shape') shapePrefs.filled = filledShape;
        redraw();
    };
    moveShape.onclick = () => {
        if (!moveShape.disabled) {
            moving = !moving;
            refreshDelete();
        }
    };
    corner.onclick = () => {
        if (!corner.disabled) {
            const p = anchors[selected];
            anchors[selected] = cornerPoint(p.x, p.y);
            fitDraft();
            redraw();
            settlePalisade();
        }
    };
    smooth.onclick = () => {
        if (!smooth.disabled) {
            const p = anchors[selected];
            anchors[selected] = { x: p.x, y: p.y };
            fitDraft();
            redraw();
            settlePalisade();
        }
    };
    button.onclick = () => {
        if (pending || auto.awaiting || (drawMode() && hasDraft())) return;
        if (drawMode()) ctx.selectTool('paint');
        if (ctx.tool() !== 'paint') ctx.selectTool('paint');
        mode(!enabled);
    };
    function showMonolithProfile(stone) {
        if (stone && placeableStyle) {
            placeableStyle.value = 'stone';
            monolithTemplate.value = stone.template ?? '';
            monolithFull.checked = stone.full ?? false;
            monolithLintels.checked = stone.lintels ?? false;
            monolithScale = stone.scale ?? 1;
            monolithLayoutScale = stone.layoutScale ?? 1;
            monolithLinkScale.checked = stone.linkScale ?? false;
            monolithScaleInput.value = String(Math.round(100 * monolithScale));
            monolithSpacingVariance = stone.spacingVariance ?? 0;
            monolithAge.value = stone.age ?? 0;
            monolithTemplateImperfection = stone.template ? stone.imperfection ?? 0 : 0;
            monolithImperfection.value = stone.template ? 0 : stone.imperfection ?? 0;
            monolithSeed.value = stone.seed ?? 0;
            monolithUpright.value = stone.ref ?? (stone.template ? '' : defaultMonolithRef);
            if (!stone.template) {
                monolithLayout.value = stone.count === undefined ? 'spacing' : 'count';
                if (stone.count === undefined) monolithGap.value = String(stone.gap);
                else monolithCount.value = String(stone.count);
            }
        }
    }
    function load(c) {
        clear();
        if (c && waterfallIdentity(c.id)) {
            if (!waterfallLayersWritable(stateOf(sheet()).layers)) return;
            design = { featureKind: 'waterfall', layerId: 'water', profile: c.profile };
            fallContext = currentFallContext();
            id = c.id;
            base = c.version;
            anchors = structuredClone(c.anchors);
            selected = 0;
            list.value = id;
            showProfile();
            loadedDraft = draftSignature();
            redraw();
            return;
        }
        if (!c || !curveLayer(sheet(), c).visible || curveLayer(sheet(), c).locked) return;
        legacyCedarGuide = legacyCedarStockOutline(c);
        if (c.authoringOnly) {
            design = {
                featureKind: c.featureKind,
                layerId: curveLayer(sheet(), c).id,
                profile: {
                    ...defaultDrawProfile(c.featureKind),
                    ...c.profile,
                    ...(c.featureKind === 'road' && c.profile?.paintMaterial == null
                        ? { paintMaterial: c.generation ? c.texture : DEFAULT_ROAD_MATERIAL }
                        : {}),
                    ...(c.featureKind === 'lake' && c.profile?.depthPreset === undefined ? { depthPreset: 'bowl' } : {}),
                },
            };
            if (dryStoneProfile()) {
                delete design.profile.palisade;
                // Old persisted curves predate the controls; normalize the draft,
                // not the area record, before setting range inputs (HTML defaults to 50).
                design.profile.dryStone = dryStoneSettings(dryStoneProfile());
            }
        }
        id = c.id;
        base = c.version;
        showMonolithProfile(c.profile?.monolith);
        list.value = id;
        anchors = structuredClone(c.anchors);
        if (palisadeDesign()) palisadeGateReference = structuredClone(anchors);
        shapeKind = savedCurveShape(c);
        if (zigzag() && zigzagTurn) zigzagTurn.value = String(cedarAngular() ? design.profile.cedarAngularTurn ?? 45 : curveGeometry.angularFenceTurn(anchors));
        if (zigzag() && !rigidAngular() && anchors.length >= 2) requestedAngularLead =
            Math.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y);
        // Bind the restored identity and construction before filling controls.
        // The previously open editor may have left the selector on Megalith;
        // its DOM values must never reset a saved stake's custom offsets.
        showProfile();
        filledShape = !!c.fill;
        selected = 0;
        if (!design) ctx.selectTexture(c.texture);
        radius = c.radius;
        if (!design) {
            ctx.sizeIn.value = radius;
            ctx.strengthIn.value = c.strength;
            ctx.sizeIn.oninput();
        }
        showWidth();
        loadedDraft = draftSignature();
        redraw();
    }
    list.onchange = () => {
        if (!pending && !auto.awaiting && !(drawMode() && hasDraft())) {
            if (!list.value && design && drawMode()) {
                const next = { ...design, profile: { ...profiles.get(design.featureKind), ...(cedarDesign() && { cedarRail: true }), ...(modularProfile() && { modularBarrier: modularProfile() }), ...(dryStoneProfile() && { dryStone: defaults.get().profile }) } };
                if (dryStoneProfile()) delete next.profile.palisade;
                clear();
                design = next;
                if (waterfallDesign()) fallContext = currentFallContext();
                if (lakeDesign()) shapeKind = 'freeform';
                if (dryStoneProfile()) { shapeKind = defaults.get().shape; resetWallBoxes(); }
                if (modularProfile()?.style === 'wattle') {
                    design.profile.modularBarrier = { ...modularProfile(), span: WATTLE_SPLINE_SPAN };
                    shapeKind = WATTLE_SPLINE;
                }
                showProfile();
                refreshDelete();
            } else if (!list.value && design) mode(false);
            else if (!list.value && drawMode() === 'shape') {
                clear();
                restoreShapePreferences();
            } else load(savedRecord(list.value));
        } else list.value = id || '';
    };
    addNode.onclick = () => {
        if (inserting) endInsertion();
        else {
            const blocked = insertionBlock();
            if (blocked) {
                say(blocked);
                return;
            }
            moving = false;
            inserting = true;
        }
        refreshDelete();
    };
    if (cullButton) {
        cullButton.onclick = () => {
            const blocked = cullBlock();
            if (blocked) return say(blocked);
            try {
                const a = sheet(), result = previewSplineCull(a, savedRecord(id), ctx.thingsTool?.originals ?? [], leanOptions());
                if (!result.removed.length) return say(result.reason);
                cullPreview = { area:a, id, base, result };
                const count = result.removed.length;
                $('paintCurveCullSummary').textContent = count + (count === 1 ? ' redundant handle highlighted.' :
                    ' redundant handles highlighted.') + ' Applying keeps the shape and existing pieces.';
                redraw();
                say('Cull preview only. Apply cull to remove the highlighted handles.');
                $('paintCurveCullApply').focus();
            } catch (error) {
                say(error.message);
            }
        };
        $('paintCurveCullCancel').onclick = () => {
            cullPreview = null;
            redraw();
            cullButton.focus();
            say('Cull preview cancelled; no handles removed.');
        };
        $('paintCurveCullApply').onclick = async () => {
            if (!cullPreview) return;
            const { area, id: saved, base: before, result } = cullPreview, blocked = cullBlock();
            if (blocked || area !== sheet() || saved !== id || before !== base) {
                cullPreview = null;
                redraw();
                return say(blocked || 'The spline changed. Preview Cull handles again.');
            }
            const command = operation({ type:'brush', tool:'paint',
                curve:{ action:'cullHandles', id:saved, base:before, anchors:result.anchors } });
            const version = command.curve.version;
            cullPreview = null;
            pending = version;
            refreshDelete();
            try {
                await submit(command, version);
                if (area !== sheet() || saved !== id || pending !== version) return;
                const record = savedRecord(saved);
                if (record?.version === version) load(record);
                say('Redundant handles removed. Use Undo to restore them.');
            } catch (error) {
                if (pending === version) say(error.message);
            } finally {
                if (pending === version) pending = null;
                redraw();
            }
        };
    }
    function removeSelectedNode() {
        if (removeNode.disabled || pending || inserting || anchors.length <= minimum() || selected < 0) return false;
        anchors.splice(selected, 1);
        selected = Math.min(selected, anchors.length - 1);
        fitDraft();
        redraw();
        settlePalisade();
        return true;
    }
    removeNode.onclick = removeSelectedNode;
    function screen(p, rect) {
        const v = ground(p).project(view.camera);
        return new THREE.Vector2(rect.left + ((1 + v.x) * rect.width) / 2, rect.top + ((1 - v.y) * rect.height) / 2);
    }
    function nearest(e, lineOnly = false) {
        const rect = canvas.getBoundingClientRect(),
            mouse = new THREE.Vector2(e.clientX, e.clientY);
        const visible = (p, q = null, t = 0) =>
            !view.splinePointVisible || view.splinePointVisible(q ? ground(p).lerp(ground(q), t) : ground(p),!!dryStoneProfile());
        // A visible gate marker must win over a nearby wall node or its line.
        if (!lineOnly) {
            const gate = targets.filter(t=>t.part==='dry-stone-gate').map(t=>({t,d:screen(t,rect).distanceTo(mouse)})).filter(({t,d}) => d < 11 && visible(t)).sort((a,b)=>a.d-b.d)[0]?.t;
            if (gate) return gate;
            const missed=targets.find(t=>t.part==='wall-join-review'&&screen(t,rect).distanceTo(mouse)<10&&visible(t));
            if(missed)return missed;
            const stem = targets.find(t=>t.part==='t-stub-direction');
            if (stem && screen(stem,rect).distanceTo(mouse)<11 && visible(stem)) return stem;
            const cut = targets.find(t=>t.part==='t-cut-join');
            if (cut && screen(cut,rect).distanceTo(mouse)<13 && visible(cut)) return cut;
        }
        let hit = null,
            best = 11;
        for (const t of lineOnly ? [] : targets) {
            const d = screen(t, rect).distanceTo(mouse);
            if (d < best && visible(t)) {
                best = d;
                hit = t;
            }
        }
        if (hit) return hit;
        // Measure on the displayed line, with a tolerance in screen pixels at any zoom.
        let start = path.length ? screen(path[0], rect) : null;
        best = 7;
        for (let i = 1; i < path.length; i++) {
            const end = screen(path[i], rect),
                line = end.clone().sub(start);
            const f = Math.max(0, Math.min(1, mouse.clone().sub(start).dot(line) / (line.lengthSq() || 1)));
            const d = start.clone().addScaledVector(line, f).distanceTo(mouse);
            if (d < best && visible(path[i - 1], path[i], f)) {
                const p = path[i],
                    prev = path[i - 1],
                    t0 = p.segment === prev.segment ? prev.t : 0;
                best = d;
                hit = { part: 'line', index: p.segment, t: t0 + f * (p.t - t0), lo: t0, hi: p.t };
                if (dryStoneProfile() && !hasWallFeatures(dryStoneProfile()) && (dryStoneAngledShape(shapeKind) || shapeKind==='circle'))
                    hit.point = { x:prev.x+f*(p.x-prev.x), y:prev.y+f*(p.y-prev.y) };
            }
            start = end;
        }
        return hit;
    }
    // Refine the projected polyline hit on the actual cubic. Interpolating t
    // on a chord alone is not exact, even for a straight zero-handle edge.
    function insertionHit(e) {
        const hit = nearest(e, true);
        if (!hit) return null;
        if (hit.point && dryStoneAngledShape(shapeKind)) return hit.t>0.001 && hit.t<0.999 ? hit : null;
        const rect = canvas.getBoundingClientRect(),
            mouse = new THREE.Vector2(e.clientX, e.clientY);
        const point = t => curvePoint(anchors, hit.index, t, closed());
        const distance = t => screen(point(t), rect).distanceToSquared(mouse);
        let lo = hit.lo,
            hi = hit.hi;
        for (let i = 0; i < 32; i++) {
            const left = lo + (hi - lo) / 3,
                right = hi - (hi - lo) / 3;
            if (distance(left) <= distance(right)) hi = right;
            else lo = left;
        }
        const t = (lo + hi) / 2,
            p = point(t),
            a = sheet();
        if (t <= 0.001 || t >= 0.999 || distance(t) > 49 || p.x < 0 || p.y < 0 || p.x > a.sizeX || p.y > a.sizeY) return null;
        return { index: hit.index, t, point: p };
    }
    function insertAt(hit) {
        if (dryStoneProfile() && dryStoneAngledShape(shapeKind)) anchors.splice(hit.index + 1, 0, cornerPoint(hit.point.x, hit.point.y));
        else anchors = insertAnchor(anchors, hit.index, hit.t, closed());
        selected = hit.index + 1;
        endInsertion();
        fitDraft();
        redraw();
    }
    function hoverInsertion(e) {
        clearGhost();
        if (e.altKey || ctx.picking()) return;
        const hit = insertionHit(e);
        if (!hit) return;
        const geometry = new THREE.BufferGeometry().setFromPoints([ground(hit.point)]);
        const material = new THREE.PointsMaterial({
            color: 0xffb74a,
            size: 14,
            sizeAttenuation: false,
            depthTest: !view.splineXray,
            depthWrite: false,
        });
        ghost = new THREE.Points(geometry, material);
        ghost.renderOrder = 10;
        group.add(ghost);
    }
    function extensionBlock() {
        if (legacyCedarGuide) return 'Preview a replacement for the missing guide first.';
        if (constructionPreview()) return finishConstruction;
        if (!id || !palisadeDesign() || closed()) return 'Open a saved fence with an open end.';
        if (anchors.length >= (dryStoneProfile() ? limit() : MAX_ANCHORS)) return 'This barrier has reached its node limit.';
        if (currentWallFeatures().length) return 'Remove the attached wall features before adding a corner or extending this wall.';
        if (dryStoneProfile() && !dryStoneAngledShape(shapeKind) && !(shapeKind === 'road' && anchors.length === 2))
            return 'Use an open angled run or a straight two-point wall to extend dry-stone legs.';
        if (selected < 0 || (selected !== 0 && selected !== anchors.length - 1)) return 'Select either endpoint first.';
        if (pending || auto.awaiting || drag || inserting || ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()))
            return 'Finish the current edit on a writable map.';
        if (woodenDesign() && selected === 0 && gateMarkers().length)
            return 'Extend a gated wooden fence from its last endpoint to preserve gate stations.';
        const modular = modularProfile();
        if (modular && (!modularCornerShape(modular, 'open-polyline') || (modular.style === 'wattle' && modular.span !== 0.6)))
            return 'This stock has no qualified angled continuation. Use the 60 cm Woven wattle stock for Wattle corners.';
        return '';
    }
    const straightLegPoint = (p, origin, adjacent, reverse = false) => {
        const modular = modularProfile();
        const length = modular?.span ?? (cedarDesign() ? CEDAR_RAIL_LENGTH : 0);
        return length ? snapBarrierLeg(origin, p, length, modular ? adjacent : undefined, 1,
            modular ? modularOpenTurns(modular, reverse) : undefined) : p;
    };
    function hoverExtension(e, p) {
        clearGhost();
        if (!p || e.altKey || ctx.picking() || extensionBlock()) return;
        const origin = anchors[extendFrom], adjacent = anchors[extendFrom === 0 ? 1 : anchors.length - 2];
        const end = straightLegPoint(p, origin, adjacent, extendFrom === 0);
        const geometry = new THREE.BufferGeometry().setFromPoints([ground(origin), ground(end)]);
        ghost = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x64e9ed, depthTest: !view.splineXray, depthWrite: false }));
        ghost.renderOrder = 9;
        group.add(ghost);
    }
    if (extendFence) extendFence.onclick = () => {
        const reason = extensionBlock();
        if (reason) return say(reason);
        extendFrom = extendFrom === null ? selected : null;
        clearGhost();
        moving = false;
        refreshDelete();
        if (extendFrom !== null) say('Click where the next leg ends. Escape cancels.');
    };
    function extendFenceAt(e, p, before) {
        const reason = extensionBlock();
        if (reason) return say(reason);
        const index = extendFrom, first = index === 0;
        const origin = anchors[index], adjacent = anchors[first ? 1 : anchors.length - 2];
        const modular = modularProfile();
        const point = straightLegPoint(p, origin, adjacent, first);
        if (Math.hypot(point.x - origin.x, point.y - origin.y) < 0.15)
            return say('Choose the end of the new leg farther from the endpoint.');
        const gateBaseline = woodenDesign() && gateMarkers().length ? structuredClone(gateDraft()) : null;
        if (modular || dryStoneProfile()) {
            if (dryStoneProfile()) anchors = anchors.map(p => cornerPoint(p.x, p.y));
            anchors = first ? [cornerPoint(point.x, point.y), ...anchors] : [...anchors, cornerPoint(point.x, point.y)];
        } else anchors = extendOpenCurve(anchors, index, point);
        if (modular || dryStoneProfile() || shapeKind === 'open-rectangle' || zigzag()) shapeKind = 'open-polyline';
        extendFrom = null;
        selected = first ? 0 : anchors.length - 1;
        drag = { pointerId: e.pointerId, part: 'extend', before };
        if (woodenDesign()) fitDraft({ start: anchors, part: 'append', index: selected, gateBaseline });
        redraw();
    }
    function capturePalisadeGesture(force = false) {
        return (force || autoSaved() || modularProfile() || dryStoneProfile())
            ? {
                  anchors: structuredClone(anchors),
                  design: structuredClone(design),
                  shapeKind,
                  selected,
                  selectedGateId,
                  palisadeGateReference: structuredClone(palisadeGateReference),
                  palisadeFitFailure,
                  palisadeDragNotice,
                  palisadeNoticeSignature,
              }
            : null;
    }
    function beginWholeSplineDrag(e, p, before) {
        const points = path.length ? path : anchors;
        const bounds = {
            x0: Math.min(...points.map(q => q.x)),
            x1: Math.max(...points.map(q => q.x)),
            y0: Math.min(...points.map(q => q.y)),
            y1: Math.max(...points.map(q => q.y)),
        };
        canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
        drag = {
            pointerId: e.pointerId, before, part: 'whole', x: e.clientX, y: e.clientY,
            start: { ...p }, anchors: structuredClone(anchors), bounds,
        };
    }
    straightBayButton.addEventListener('dragstart',e=>{
        if(!e.dataTransfer||(!straightBayArmed&&!armStraightBay())){e.preventDefault();return;}
        straightBayDrag=true;
        e.dataTransfer.setData(straightBayMime,'straight');
        e.dataTransfer.effectAllowed='copy';
    });
    straightBayButton.addEventListener('dragend',()=>{
        if(straightBayDrag)cancelStraightBay();
    });
    canvas.addEventListener('dragover',e=>{
        if(!straightBayDrag||!e.dataTransfer?.types.includes(straightBayMime))return;
        e.preventDefault();
        e.dataTransfer.dropEffect='copy';
        previewStraightBay(e,view.pick(e.clientX,e.clientY));
    });
    canvas.addEventListener('drop',e=>{
        if(!straightBayDrag||e.dataTransfer?.getData(straightBayMime)!=='straight')return;
        e.preventDefault();
        straightBayDrag=false;
        placeStraightBay(e,view.pick(e.clientX,e.clientY));
    });
    // Desktop drag and keyboard/click placement use the same draft and validation.
    fittingTiles.addEventListener('dragstart', e => {
        const choice = e.target.closest?.('[data-feature]')?.dataset.feature;
        if (!isWallFitting(choice) || !e.dataTransfer) return;
        if (armedWallFeature !== choice && !armWallFeature(choice)) { e.preventDefault(); return; }
        draggedWallFitting = choice;
        e.dataTransfer.setData('application/x-finux-wall-fitting', choice);
        e.dataTransfer.effectAllowed = 'copy';
    });
    fittingTiles.addEventListener('dragend', () => {
        if (draggedWallFitting && armedWallFeature === draggedWallFitting) cancelWallFeature();
        draggedWallFitting = '';
    });
    canvas.addEventListener('dragover', e => {
        if (!draggedWallFitting || !e.dataTransfer?.types.includes('application/x-finux-wall-fitting')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        move(e, view.pick(e.clientX, e.clientY));
    });
    canvas.addEventListener('drop', e => {
        if (!draggedWallFitting || e.dataTransfer?.getData('application/x-finux-wall-fitting') !== draggedWallFitting) return;
        e.preventDefault();
        draggedWallFitting = '';
        down(e, view.pick(e.clientX, e.clientY));
    });
    function down(e, p) {
        if (!enabled || !editing() || e.altKey || ctx.picking()) return false;
        if (legacyCedarGuide) return true;
        if (pending || layerBlocked() || ctx.readOnly?.() || (ctx.connected && !ctx.connected())) return true;
        if (constructionPreview()) { say(finishConstruction); return true; }
        if (straightBayArmed) return placeStraightBay(e,p);
        if (drag?.part === 'dry-stone-gate') return true;
        if (armedWallFeature) {
            try {
                const { profile,split,termination,choice,corner,stubBearing,splineJunction } = featureCandidate(e, p);
                const featureId=armedWallFeatureId;
                cancelWallFeature();
                if(corner){
                    anchors=corner.anchors.map(({x,y})=>cornerPoint(x,y));
                    shapeKind=corner.shapePreset;
                    design.profile.dryStone=corner.dryStone;
                    selected=anchors[0].x===corner.next.x && anchors[0].y===corner.next.y ? 0 : anchors.length-1;
                    redraw();
                    placementMessage(corner.angle+'° corner draft. Apply after the fit is ready.');
                    return true;
                }
                if(termination){
                    if(JSON.stringify(profile)===JSON.stringify(dryStoneProfile())){
                        placementMessage('This fitting is already in place.');
                        return true;
                    }
                    design.profile.dryStone=profile;
                    redraw();
                    placementMessage((choice===postChoice?'End Post':'Tapered end')+' draft; Apply after the fit is ready.');
                    return true;
                }
                if(splineJunction){
                    loopBreakDraft={spline:true,fraction:splineJunction.fraction,stubId:crypto.randomUUID(),stubBearing};
                    canvas.tabIndex=-1;canvas.focus({preventScroll:true});
                    redraw();
                    placementMessage('T snapped to the spline. Apply to place it, or pull the purple tip.');
                    return true;
                }
                if(split){
                    shapeKind=split.shapePreset;
                    anchors=split.anchors.map(a=>cornerPoint(a.x,a.y));
                    design={...design,profile:split.profile};
                    selected=0;loopBreakDraft={x:p.x,y:p.y,stubId:crypto.randomUUID(),stubBearing,autoFit:true};
                    canvas.tabIndex=-1;canvas.focus({preventScroll:true});
                    stubSplit=split; roundedBreak=split.roundedLeg ? split : null;
                    redraw();
                    placementMessage('Fitting the T-junction. Apply when ready, or pull the purple tip to aim or resize. Hold Shift for 90°.');
                    return true;
                }
                ctx.notifyPlacement?.('Fitting the feature to the wall…', 'working');
                updateWallFeatureProfile(profile,featureId);
            } catch (error) { placementMessage(error.message, 'blocked'); }
            return true;
        }
        const before = capturePalisadeGesture();
        const gateHit = hasWallFeatures(dryStoneProfile()) && nearest(e)?.part === 'dry-stone-gate';
        if (inserting && !gateHit) {
            canvas.tabIndex = -1;
            canvas.focus({ preventScroll: true });
            const blocked = insertionBlock();
            if (blocked) {
                endInsertion();
                refreshDelete();
                say(blocked);
                return true;
            }
            const hit = insertionHit(e);
            if (hit) {
                if (before) drag = { pointerId: e.pointerId, part: 'insert', before };
                insertAt(hit);
            } else say('Click an editable boundary between its existing nodes.');
            return true;
        }
        if (!p) return true;
        canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
        if (extendFrom !== null) {
            extendFenceAt(e, p, before);
            return true;
        }
        const hit = nearest(e);
        if(hit?.part==='wall-join-review'){previewWallJoin(hit.end);return true;}
        if (hit?.part === 't-cut-join') {
            drag={part:hit.part,pointerId:e.pointerId,x:e.clientX,y:e.clientY,before,startPoint:{...p}};
            redraw();
            return true;
        }
        if (hit?.part === 't-stub-direction') {
            const [root,tip]=stubDirectionPoints();
            const branch=savedRecord(id), host=loopBreakDraft ? savedRecord(id) : savedRecord(branch?.junctionStubOf);
            const fraction=loopBreakDraft?.spline ? loopBreakDraft.fraction : branch?.junctionStation;
            let previous=loopBreakDraft&&!loopBreakDraft.spline ? stubSplit?.anchors?.at(-2) : host?.anchors?.at(-2);
            if(fraction!==undefined)try{previous=splineJunctionSeat(host,fraction).previous;}catch{}
            const normal=dryStoneStubNormal(root,previous,tip);
            drag={part:hit.part,pointerId:e.pointerId,x:e.clientX,y:e.clientY,before,
                startPoint:{...p},tip:{...tip},root:{...root},normal,stubBearing:loopBreakDraft?.stubBearing,stubLength:loopBreakDraft?.stubLength};
            redraw();
            say('Pull the tip to resize or aim. Hold Shift for a right angle.');
            return true;
        }
        if (hit?.part === 'dry-stone-gate') {
            if (drag || (id && savedRecord(id)?.version !== base)) return true;
            endInsertion();
            selectedWallFeatureId=hit.featureId;
            const guide=dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius);
            // Keep the pointer's grab offset in arc-length space.
            drag = {
                pointerId: e.pointerId, part: 'dry-stone-gate', before: capturePalisadeGesture(true),
                x: e.clientX, y: e.clientY, startPoint: { ...p },
                featureId:hit.featureId,startFraction:currentWallFeature().fraction, guide, startProjection:guide.project(p).fraction,
            };
            redraw();
            return true;
        }
        if (hit?.part === 'gate' && palisadeDesign()) {
            selectedGateId = hit.gateId;
            drag = {
                pointerId: e.pointerId,
                before,
                part: 'gate',
                x: e.clientX,
                y: e.clientY,
                startPoint: { ...p },
                gateRecord: structuredClone(gateDraft()),
                gateId: hit.gateId,
                center: hit.center,
                reference: hit.distance,
            };
            refreshGateList();
            redraw();
            return true;
        }
        if (hit && ((moving && (closed() || palisadeDesign())) ||
            (modularProfile() && shapeKind === 'circle') || ((modularProfile() || angular()) && hit.part === 'line'))) {
            beginWholeSplineDrag(e, p, before);
            return true;
        }
        let appended = false;
        if (!hit) {
            if (ctx.tool() === 'select' || (dryStoneProfile() && id)) return true;
            if (generated() && !zigzag() && !anchors.length) {
                try {
                    const n = startingNodeCount(shapeKind, countInput.value);
                    if (dryStoneProfile() && n > limit()) throw new Error(`Maximum ${limit()} anchors for dry-stone walls.`);
                    counts[shapeKind] = countInput.value;
                } catch (err) {
                    say(err.message);
                    return true;
                }
            }
            if (endpointModular() && anchors.length === 2 && !startModularBends()) {
                say(modularProfile()?.catwalk ? 'Turn off the straight-only catwalk to add a bend.' :
                    'Drag an endpoint to resize this stock arc. For multiple bends, choose Woven wattle, then Add bends.');
                return true;
            }
            if (anchors.length >= limit()) { say(`Maximum ${limit()} anchors`); return true; }
            if ((closed() && id) || (generated() && anchors.length >= minimum())) return true;
            if (generated() && anchors.length === 1) {
                try {
                    const outline = outlineFromBox(anchors[0], p);
                    recordPlacement(true);
                    anchors = outline;
                } catch (err) {
                    say(err.message);
                    return true;
                }
                selected = 0;
                fitDraft();
                redraw();
                return true;
            }
            recordPlacement();
            if (waterDesign() && !anchors.length && design.profile.waterLevel === null) {
                design = { ...design, profile: { ...design.profile, waterLevel: sheet().heightAt(p.x, p.y) } };
                showProfile();
            }
            selected = anchors.length;
            const candidate=freshWallPoint(e,p);
            if(!candidate.point){say('The square turn would leave the map.');return true;}
            if(candidate.locked)$('wallSnapStatus').textContent='Right-angle lock. Hold Shift to keep the segment square.';
            else if(wallSnapOptions(e))reportWallSnap(candidate.snap);
            const raw=candidate.point;
            const point = angular() && anchors.length ? straightLegPoint(raw, anchors.at(-1), anchors.at(-2)) : raw;
            anchors.push(closed() || straightDraw() || openShape() && !splineWattle() ? cornerPoint(point.x, point.y) : { x: point.x, y: point.y });
            appended = true;
        } else selected = hit.index;
        drag = { pointerId: e.pointerId, part: hit?.part ?? 'anchor', x: e.clientX, y: e.clientY, before };
        if (endpointModular()) {
            if (appended && anchors.length === 1) {
                drag.part = 'modular-start';
                drag.origin = { ...anchors[0] };
            }
            if (appended && anchors.length === 2) snapModularAnchor(1, p);
            if (drag.part === 'anchor') {
                drag.startPoint = { x: p.x, y: p.y };
                drag.startAnchor = { ...anchors[selected] };
            }
            if (!['modular-start', 'anchor'].includes(drag.part)) {
                drag = null;
                return true;
            }
        }
        if (woodenDesign() && anchors.length >= minimum()) {
            // Capture the raw clicked/selected geometry before any fitting.
            // Every pointer event in this gesture uses the same baseline.
            drag.startAnchors = structuredClone(anchors);
            drag.startPoint = { x: p.x, y: p.y };
            drag.anchorIndex = selected;
            if (gateMarkers().length) drag.gateBaseline = structuredClone(gateDraft());
            if (appended) fitDraft({ start: drag.startAnchors, part: 'append', index: selected, gateBaseline: drag.gateBaseline });
        }
        if (hit && generated() && anchors.length >= minimum()) {
            const resize = beginPresetResize(hit, p);
            if (!resize) {
                drag = null;
                redraw();
                return true;
            }
            drag.part = 'resize';
            drag.resize = resize;
            drag.startAnchors ??= structuredClone(anchors);
            drag.anchorIndex = selected;
        }
        if (drag.part === 'line' && !angular()) {
            const t = hit.t;
            const left = 3 * t * (1 - t) ** 2,
                right = 3 * (1 - t) * t ** 2;
            const norm = left ** 2 + right ** 2;
            if (norm > 0.000001) {
                drag.bend = {
                    start: p,
                    outgoing: handles(anchors, selected, closed() && anchors.length >= 3).outgoing,
                    incoming: handles(anchors, (selected + 1) % anchors.length, closed() && anchors.length >= 3).incoming,
                    left: left / norm,
                    right: right / norm,
                };
            }
        }
        redraw();
        return true;
    }
    function beginPresetResize(hit, point) {
        const points = path.length ? path : anchors;
        const left = Math.min(...points.map(q => q.x));
        const right = Math.max(...points.map(q => q.x));
        const bottom = Math.min(...points.map(q => q.y));
        const top = Math.max(...points.map(q => q.y));
        const centre = { x: (left + right) / 2, y: (bottom + top) / 2 };
        const grip = hit.point ?? (hit.part === 'line' ? curvePoint(anchors, hit.index, hit.t, closed()) : hit);
        const dx = grip.x - centre.x;
        const dy = grip.y - centre.y;
        const radiusSquared = dx * dx + dy * dy;
        if (radiusSquared < 1e-8) return null;
        const a = sheet();
        const maxScaleX = Math.min(centre.x / (centre.x - left),
            (a.sizeX - centre.x) / (right - centre.x));
        const maxScaleY = Math.min(centre.y / (centre.y - bottom),
            (a.sizeY - centre.y) / (top - centre.y),
        );
        const maxScale = Math.min(maxScaleX, maxScaleY);
        const minSpan = Math.min(right - left, top - bottom);
        if (minSpan <= 0 || maxScale <= 0) return null;
        const minScale = Math.min(1, maxScale, SPACING / minSpan);
        return { centre, dx, dy, radiusSquared, minScale, maxScale, point, maxScaleX, maxScaleY, width: right - left, height: top - bottom };
    }
    function doubleClick(e) {
        if (!enabled || !editing() || e.altKey || ctx.picking()) return false;
        if (armedWallFeature || nearest(e)?.part === 'dry-stone-gate') return true;
        if (insertionBlock()) return false;
        const hit = insertionHit(e);
        if (!hit) return false;
        insertAt(hit);
        settlePalisade();
        return true;
    }
    function showWallPlacementGhost(e,p) {
        clearGhost();
        try {
            const {projected,stub}=featureCandidate(e,p);
            const target = stub ? dryStonePath(anchors,closed(),shapeKind,dryStoneProfile().cornerRadius) : null;
            const station=target?.project(projected).station;
            const points=stub ? [...stub.anchors,target.at(station-.6),target.at(station+.6)] : [projected];
            const geometry=new THREE.BufferGeometry().setFromPoints(points.map(ground));
            if(stub){
                const branch=new THREE.Color(0xe8a1ff),seat=new THREE.Color(0x58e9db);
                geometry.setAttribute('color',new THREE.Float32BufferAttribute([...branch.toArray(),...branch.toArray(),...seat.toArray(),...seat.toArray()],3));
            }
            ghost=stub
                ? new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({vertexColors:true,depthWrite:false}))
                : new THREE.Points(geometry,new THREE.PointsMaterial({color:0xffb74a,size:16,sizeAttenuation:false,depthTest:!view.splineXray}));
            ghost.renderOrder=10;
            if (stub && view.addWallEditGuides) view.addWallEditGuides(ghost);
            else view.scene.add(ghost);
        } catch { /* Only a valid snap is shown. Click reports the fit reason. */ }
    }
    function move(e, p) {
        if (straightBayArmed) { previewStraightBay(e,p); return true; }
        if (armedWallFeature) {
            if (armedWallFeature===wallBreakChoice || isCorner(armedWallFeature)) stubHover={e,p};
            showWallPlacementGhost(e,p);
            return true;
        }
        if (drag?.part === 'extend') return true;
        if (extendFrom !== null) {
            hoverExtension(e, p);
            return true;
        }
        if (inserting) {
            if (insertionBlock()) {
                endInsertion();
                refreshDelete();
            } else hoverInsertion(e);
            return true;
        }
        if(!drag&&!id&&dryStoneProfile()&&drawMode()){
            clearGhost();
            if(p){
                const {point,snap,locked}=freshWallPoint(e,p);
                if(locked)$('wallSnapStatus').textContent=point?'Right-angle lock.':'The square turn would leave the map.';
                else if(wallSnapOptions(e))reportWallSnap(snap);
                const color=locked||snap?.kind==='join'?0x58e9db:0xffbb56;
                if(point&&shapeKind==='open-polyline'&&anchors.length){
                    ghost=new THREE.Line(new THREE.BufferGeometry().setFromPoints([ground(anchors.at(-1)),ground(point)]),
                        new THREE.LineBasicMaterial({color,depthWrite:false,depthTest:!view.splineXray}));
                }else if(point&&snap){
                    ghost=new THREE.Points(new THREE.BufferGeometry().setFromPoints([ground(point)]),
                        new THREE.PointsMaterial({color,size:14,sizeAttenuation:false,depthTest:!view.splineXray}));
                }
                if(ghost){ghost.renderOrder=10;view.scene.add(ghost);}
            }
        }
        if (!drag || drag.pointerId !== e.pointerId) return false;
        if (drag.part === 'insert') return true;
        if (drag.part === 'legacy-cedar') {
            if (!p || (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<3&&!drag.moved)) return true;
            const dx=p.x-drag.start.x,dy=p.y-drag.start.y;
            drag.moved=true;
            try {
                const fitted=legacyCedarTranslation(sheet(), drag.record, dx, dy);
                drag.preview={dx,dy,dz:fitted.dz};
                drag.error='';
            } catch(err) {
                drag.preview=null;
                drag.error=err.message;
            }
            redraw();
            return true;
        }
        if (drag.part === 'dry-stone-gate') {
            if (!p) {
                drag.error = 'Keep the gate on the wall inside this area.';
                redraw();
                return true;
            }
            if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 1 && !drag.moved && !drag.error) return true;
            drag.moved = true;
            const {guide,startProjection,startFraction}=drag;
            const raw=startFraction+guide.project(p).fraction-startProjection;
            const fraction=guide.closed?((raw%1)+1)%1:raw;
            drag.fraction = Math.max(0, Math.min(1, fraction));
            try {
                const profile=validateFeatureProfile(replaceWallFeature(dryStoneProfile(),drag.featureId,currentWallFeature().choice,fraction));
                design.profile.dryStone = profile;
                drag.error = '';
            } catch (error) {
                drag.error = error.message;
            }
            redraw();
            return true;
        }
        if (!p || (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 1 && !drag.moved)) return true;
        if (drag.part==='t-cut-join') {
            const {startPoint,before}=drag;
            const {first,point}=pullDryStoneCutEnd(stubSplit,{x:p.x-startPoint.x,y:p.y-startPoint.y});
            anchors=structuredClone(before.anchors);
            selected=first?0:anchors.length-1;
            Object.assign(anchors[selected],point);
            drag.moved=true;
            redraw();
            return true;
        }
        if (drag.part==='t-stub-direction') {
            const {root,tip,startPoint,normal}=drag;
            const dx=tip.x-root.x+p.x-startPoint.x,dy=tip.y-root.y+p.y-startPoint.y;
            if (Math.hypot(dx,dy)<.05) return true;
            const locked=e.shiftKey && normal;
            const bearing=locked ? Math.atan2(normal.y,normal.x) : Math.atan2(dy,dx);
            const length=Math.max(MIN_T_STUB_LENGTH,locked ? dx*normal.x+dy*normal.y : Math.hypot(dx,dy));
            if (!drag.moved && loopBreakDraft && wallIncludesStub) { removeWallMesh(); wallSignature=''; wallReady=false; }
            drag.moved=true;
            if (loopBreakDraft) Object.assign(loopBreakDraft,{stubBearing:bearing,stubLength:length});
            else {
                const next=dryStoneStubTip(root,length,bearing);
                // Give invalid bearings a visible explanation; never apply a
                // rotated saved stem through the host or an unrelated wall.
                try { validateDryStoneStubDirection(sheet(),[root,next],id,savedRecord(id).junctionStubOf); drag.error=''; }
                catch (error) { drag.error=error.message; redraw(); return true; }
                anchors[1]={...anchors[1],...next};
            }
            redraw();
            return true;
        }
        if (endpointModular() && ['modular-start', 'anchor'].includes(drag.part)) {
            if (drag.part === 'modular-start' && Math.hypot(p.x - drag.origin.x, p.y - drag.origin.y) < 0.15) return true;
            drag.moved = true;
            if (drag.part === 'modular-start') {
                selected = 1;
                snapModularAnchor(1, p);
            } else {
                const point = {
                    x: drag.startAnchor.x + p.x - drag.startPoint.x,
                    y: drag.startAnchor.y + p.y - drag.startPoint.y,
                };
                const area = sheet();
                point.x = Math.max(0, Math.min(area.sizeX, point.x));
                point.y = Math.max(0, Math.min(area.sizeY, point.y));
                if (anchors.length === 2) snapModularAnchor(selected, point);
                else anchors[0] = point;
            }
            redraw();
            return true;
        }
        if (drag.part === 'gate') {
            drag.moved = true;
            try {
                const point = { x: drag.center.x + p.x - drag.startPoint.x, y: drag.center.y + p.y - drag.startPoint.y };
                const station = projectPalisadeStation(sheet(), drag.gateRecord, point, drag.reference);
                drag.reference = station;
                gateProposal(fitGate(drag.gateRecord, drag.gateId, station), drag.gateId);
            } catch (err) {
                palisadeFitFailure = err.message;
                palisadeNoticeSignature = draftSignature();
                redraw();
            }
            return true;
        }
        if (drag.startAnchors) {
            drag.moved = true;
            anchors = structuredClone(drag.startAnchors);
        }
        if (drag.startAnchors) selected = drag.anchorIndex;
        const anchor = anchors[selected];
        if (drag.part === 'whole') {
            drag.moved = true;
            const a = sheet(),
                { x0, x1, y0, y1 } = drag.bounds;
            const x = Math.max(-x0, Math.min(a.sizeX - x1, p.x - drag.start.x));
            const y = Math.max(-y0, Math.min(a.sizeY - y1, p.y - drag.start.y));
            const options=!closed()&&!savedRecord(id)?.junctionStubOf&&!a.paintCurves.some(r=>r.junctionStubOf===id)?wallSnapOptions(e):null;
            const delta=options?snapDryStoneTranslation(drag.anchors,{x,y},options):{x,y};
            if(options)reportWallSnap(delta.hit);
            anchors = drag.anchors.map(q => ({ ...q, x: q.x + delta.x, y: q.y + delta.y }));
        } else if (drag.part === 'resize') {
            const { centre, dx, dy, radiusSquared, minScale, maxScale, point } = drag.resize;
            const projected = 1 + ((p.x - point.x) * dx + (p.y - point.y) * dy) / radiusSquared;
            const scale = Math.max(minScale, Math.min(maxScale, projected));
            let sx = scale, sy = scale;
            if (dryStoneProfile() && ['rectangle', 'open-rectangle'].includes(shapeKind) && !$('dryStoneAspect').checked && !e.shiftKey) {
                const { maxScaleX, maxScaleY, width, height } = drag.resize;
                sx = rectangleAxisScale(dx, p.x - point.x, width, maxScaleX, SPACING);
                sy = rectangleAxisScale(dy, p.y - point.y, height, maxScaleY, SPACING);
            }
            for (const q of anchors) {
                q.x = centre.x + (q.x - centre.x) * sx;
                q.y = centre.y + (q.y - centre.y) * sy;
                for (const handle of [q.incoming, q.outgoing]) {
                    if (!handle) continue;
                    handle.x *= sx;
                    handle.y *= sy;
                }
            }
            if (zigzag()) anchors = zigzagOutline(anchors[0], anchors.at(-1));
            if (regularModular()) anchors = fitRegularStockPolygon(modularProfile(), anchors);
            if ((cedarDesign() || cornerModular()) && ['rectangle', 'square', 'open-rectangle'].includes(shapeKind)) {
                anchors = outlineFromBox(
                    { x: Math.min(...anchors.map(q => q.x)), y: Math.min(...anchors.map(q => q.y)) },
                    { x: Math.max(...anchors.map(q => q.x)), y: Math.max(...anchors.map(q => q.y)) },
                );
            }
        } else if (drag.part === 'anchor') {
            const next = { x: drag.startPoint ? anchor.x + p.x - drag.startPoint.x : p.x,
                y: drag.startPoint ? anchor.y + p.y - drag.startPoint.y : p.y };
            if (roundedBreak && (selected === 0 || selected === anchors.length - 1)) {
                const first = selected===0, snapped=constrainRoundedBreakEnd(roundedBreak,next,first,anchors[first?anchors.length-1:0]);
                anchor.x=snapped.x; anchor.y=snapped.y;
            } else if (angular() && modularProfile() && (selected === 0 || selected === anchors.length - 1)) {
                const first = selected === 0, origin = anchors[first ? 1 : anchors.length - 2];
                const adjacent = anchors[first ? 2 : anchors.length - 3];
                const snapped = straightLegPoint(next, origin, adjacent, first);
                anchor.x = snapped.x;
                anchor.y = snapped.y;
            } else {
                const options=!(selected===0&&savedRecord(id)?.junctionStubOf)?wallSnapOptions(e):null;
                const hitSnap=options?snapDryStonePoint(next,options):null, point=hitSnap??next;
                if(options)reportWallSnap(hitSnap);
                anchor.x = point.x;
                anchor.y = point.y;
            }
        } else if (drag.part === 'line') {
            const bend = drag.bend;
            if (!bend) return true;
            const a = sheet();
            // Minimum handle displacement that moves B(t) by the pointer delta, keeping both end anchors fixed.
            const shifted = (origin, control, weight) => ({
                x: Math.max(-a.sizeX, Math.min(a.sizeX, control.x - origin.x + (p.x - bend.start.x) * weight)),
                y: Math.max(-a.sizeY, Math.min(a.sizeY, control.y - origin.y + (p.y - bend.start.y) * weight)),
            });
            anchor.outgoing = shifted(anchor, bend.outgoing, bend.left);
            const next = anchors[(selected + 1) % anchors.length];
            next.incoming = shifted(next, bend.incoming, bend.right);
        } else if (drag.startPoint) {
            const h = handles(drag.startAnchors, selected, closed())[drag.part];
            anchor[drag.part] = { x: h.x - anchor.x + p.x - drag.startPoint.x, y: h.y - anchor.y + p.y - drag.startPoint.y };
        } else anchor[drag.part] = { x: p.x - anchor.x, y: p.y - anchor.y };
        if (drag.startAnchors) fitDraft({ start: drag.startAnchors, part: drag.part, index: selected, gateBaseline: drag.gateBaseline });
        else if (woodenDesign() && drag.part === 'whole') {
            palisadeFitFailure = palisadeDragNotice = palisadeNoticeSignature = '';
            try {
                palisadePlan();
                palisadeGateReference = structuredClone(anchors);
            } catch (err) {
                palisadeFitFailure = err.message;
                palisadeNoticeSignature = draftSignature();
            }
        }
        redraw();
        return true;
    }
    async function submitLegacyCedarMove(finished) {
        if (!finished.moved || !finished.preview ||
            Math.hypot(finished.preview.dx,finished.preview.dy)<.02) {
            if (finished.error) say(finished.error);
            redraw();
            return;
        }
        const area=sheet(), record=finished.record, op=crypto.randomUUID();
        try {
            if (savedRecord(record.id)!==record || ctx.readOnly?.() || layerBlocked() ||
                (ctx.connected && !ctx.connected())) throw new Error('The fence or layer changed. Select it again.');
            pending=op;
            refreshDelete();
            const {dx,dy}=finished.preview;
            const receipt=await submit({type:'group-transform',id:record.generation.groupId,
                members:finished.members,dx,dy,angle:0,baseCurveVersion:record.version},op);
            if (sheet()===area && pending===op && receipt?.changed!==false && receipt?.result?.changed!==false)
                say('Moved the whole Cedar fence. Undo restores its previous position.');
        } catch(err) { say(err.message); }
        finally {
            if (pending===op) pending=null;
            if (sheet()===area && id===record.id) {
                const next=savedRecord(id);
                if(next && next.version!==base) load(next);
                redraw();
            }
        }
    }
    async function submitFall(remove = false) {
        const a = sheet();
        let op;
        try {
            const current = currentFallContext();
            if (!fallContext || fallContext.area !== a || fallContext.session !== current.session)
                throw new Error('Map or session changed; reopen the waterfall draft.');
            const profile = remove ? design.profile : readFallProfile();
            const command = waterfallCommand(profile, anchors, fallContext.revision, id, base, remove);
            prepareWaterfall(a, command);
            const signature = JSON.stringify(command);
            op = retry?.signature === signature && retry.op ? retry.op : crypto.randomUUID();
            retry = { signature, command, op };
            pending = op;
            refreshDelete();
            const receipt = await submit(command, op);
            if (sheet() === a && pending === op) {
                const unchanged = receipt?.result?.changed === false || receipt?.changed === false;
                finishDraw();
                say(unchanged ? 'Waterfall unchanged.' : remove ? 'Waterfall removed. Undo restores it.' : 'Waterfall saved. Reopen it from Draw → Waterfall.');
            }
        } catch (err) {
            if (!op || pending === op) say(err.message);
        } finally {
            if (pending === op) pending = null;
            refreshDelete();
        }
    }
    async function commit(continueWall = false) {
        const repeatWall=continueWall===true&&!id&&!!drawMode()&&dryStoneProfile()&&shapeKind==='open-polyline';
        if (legacyCedarGuide) return say(legacyCedarMessage);
        if (pending || drag || auto.awaiting || armedWallFeature || straightBayArmed) return;
        if (splitEndsCoincident())
            return placementMessage('Separate the wall ends at the cyan join before applying.', 'blocked');
        if (cedarDesign() && palisadeError) return say(palisadeError);
        if (autoSaved()) {
            if (auto.failure) auto.retry();
            else settlePalisade();
            return;
        }
        endInsertion();
        refreshDelete();
        if (ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected())) {
            say('Map is read-only or disconnected.');
            return;
        }
        if (id && savedRecord(id)?.version !== base) {
            say('This curve changed. Reopen it first.');
            return;
        }
        if (anchors.length < minimum()) {
            say(closed() ? 'A closed shape needs at least three anchors.' : 'Click at least two anchors to apply the curve.');
            return;
        }
        if (waterfallDesign()) return submitFall();
        if (dryStoneProfile() && (!wallReady || wallSignature !== draftSignature())) { say('Wait for a valid dry-stone fit before applying.'); return; }
        const barrier = palisadeDesign();
        const preflight = () => {
            if (cedarDesign() || modularProfile()) preparePalisade(sheet(), savedRecord(id), { id: id ?? 'preview', ...modularRecord() }, ctx.thingsTool?.originals ?? [], leanOptions());
            else if (woodenDesign()) {
                guardDraftFit();
                palisadePlan();
            } else if ((design || monolithMode()) && closed()) filledOutline(sheet(), anchors);
            else if (fill()) filledSamples(sheet(), anchors);
            else if (closed()) roadSamples(sheet(), anchors, radius, +ctx.strengthIn.value, true);
        };
        if (!barrier) try {
            preflight();
        } catch (err) {
            say(err.message);
            return;
        }
        const stone = monolithMode();
        const cedar = cedarDesign();
        const savedDesign = stone ? { ...design, profile: { ...design.profile, monolith: monolithProfile() } } : design;
        const generates = generationKind();
        if ((generates === 'road' || generates === 'stream') && design.profile.side !== 'both') {
            say('Generation supports both sides of the centreline only. Choose Both and Apply again.');
            return;
        }
        if (generates === 'stream' && (design.profile.width < 1.25 || design.profile.height < 0.25 || design.profile.height > 10)) {
            say('Streams need width at least 1.25 m and depth 0.25–10 m. Adjust the profile and Apply again.');
            return;
        }
        if (coastDesign() && !validCoastProfile(design.profile)) {
            say(
                'Coastline requires a left/right sea side, 1.25–100 m width, a shelf at least 0.625 m narrower than width, and depth 0.25–10 m.',
            );
            return;
        }
        if (lakeDesign() && (design.profile.height < 0.25 || design.profile.height > 10)) {
            say('Lake maximum depth must be 0.25–10 m.');
            return;
        }
        if (waterDesign() && design.profile.waterMode === 'source' && !Number.isFinite(design.profile.waterLevel)) {
            say('Enter an explicit water source level.');
            return;
        }
        const a = sheet(),
            filled = fill(),
            isClosed = closed(),
            signature = draftSignature();
        if (!id && !draftId) draftId = crypto.randomUUID();
        const saved = id ?? draftId;
        const command = operation({
            type: 'brush',
            tool: 'paint',
            radius: design ? Math.max(0.5, Math.min(50, design.profile.width / 2)) : filled ? 1 : radius,
            strength: design || filled ? 1 : +ctx.strengthIn.value,
            ...(palisadeDesign() ? {} : { texture: ctx.paintTexture() }),
            curve: {
                id: saved,
                base,
                anchors: structuredClone(anchors),
                ...(savedDesign ? { ...savedDesign, authoringOnly: true } : {}),
                ...(generates ? { generate: true } : {}),
                ...(constructionPreview() ? { replaceConstruction: true } : {}),
                ...(loopBreakDraft?.spline ? {attachDryStoneJunction:{
                    fraction:loopBreakDraft.fraction,stubId:loopBreakDraft.stubId,
                    stubBearing:loopBreakDraft.stubBearing,stubLength:loopBreakDraft.stubLength,
                }} : loopBreakDraft ? {breakDryStoneLoop:{...loopBreakDraft}} : {}),
                ...(filled ? { fill: true } : isClosed ? { closed: true } : {}),
                ...(shapeKind !== 'road' ? { shapePreset: shapeKind } : cedarDesign() ? { shapePreset: null } : {}),
            },
        });
        const { version } = command.curve;
        const appliedJunction = !!loopBreakDraft?.stubId;
        const cutJunction=appliedJunction&&!loopBreakDraft.spline;
        pending = version;
        refreshDelete();
        const work = barrier ? progress.begin() : null;
        const verifyCurrentDraft = () => {
            if (sheet() !== a || pending !== version || draftSignature() !== signature ||
                (id && savedRecord(id)?.version !== command.curve.base) ||
                ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()))
                throw new Error('The map, draft or editable layer changed. Reopen the spline or restore access and try again.');
        };
        try {
            if (work) {
                work.phase('Checking the barrier fit…');
                const frame = beforeBarrierWork();
                if (frame) await frame;
                verifyCurrentDraft();
                preflight();
            }
            const wallInserts=attachedWallFeatures(savedDesign?.profile.dryStone);
            if(wallInserts.length){
                work?.phase('Checking the attached gate models…');
                await checkWallFeatureModels(wallInserts.map(f => f.choice));
                verifyCurrentDraft();
            }
            const modular = savedDesign?.profile.modularBarrier;
            if (stone || cedar || modular) {
                work?.phase('Looking up the required models…');
                await (modular ? verifyModularCatalogue(planModularBarrier(a, command.curve), work) : cedar ? verifyCedarCatalogue(savedDesign.profile, work) : verifyMonolithCatalogue(savedDesign.profile.monolith, work));
                if (sheet() !== a || pending !== version) return;
            }
            if (work) {
                work.phase(ctx.sharedBarrierApply?.() ? 'Waiting for the shared editor to apply the barrier…' : 'Applying the barrier and updating the map…');
                const frame = beforeBarrierWork();
                if (frame) await frame;
                verifyCurrentDraft();
            }
            if (savedDesign?.profile.dryStone && wallMesh) {
                pendingWallId = saved;
                ctx.selectSavedWall?.(saved,true);
            }
            const receipt = await submit(command, version);
            if (sheet() === a && pending === version) {
                const unchanged = receipt?.result?.changed === false || receipt?.changed === false;
                work?.clear();
                const completedDraw = !!drawMode();
                if (repeatWall && !unchanged) {
                    const next=structuredClone(design);
                    delete next.profile.dryStone.gate;
                    delete next.profile.dryStone.features;
                    delete next.profile.dryStone.terminations;
                    clear();
                    design=next;
                    shapeKind='open-polyline';
                    showProfile();
                    redraw();
                    refreshList();
                    placementMessage('Wall saved. Click to start the next run.','ready');
                    return;
                }
                if (dryStoneProfile()) {
                    id = saved;
                    base = unchanged || (appliedJunction&&!cutJunction) ? base : version;
                    loopBreakDraft=false; stubSplit=null; roundedBreak=null; roundedBreakError='';
                    // The accepted geometry is no longer a loop-break draft. Keeping
                    // that transient signature makes the saved wall look unfinished.
                    loadedDraft = draftSignature();
                    removeStubDraftMesh();
                    if (wallIncludesStub) removeWallMesh();
                    removeWallGateModels();
                    wallScope = saved;
                    moving = false;
                    retry = null;
                    redraw();
                } else if (completedDraw) finishDraw();
                else if (isClosed || (ctx.tool() === 'select' && id)) {
                    // A guest receipt can precede its authoritative patch.
                    const record = a.paintCurves.find(c => c.id === saved);
                    if (record && (record.version === version || unchanged)) load(record);
                    else {
                        id = saved;
                        base = unchanged ? base : version;
                        loadedDraft = signature;
                        moving = false;
                        retry = null;
                        redraw();
                    }
                } else if (savedDesign) mode(false);
                else clear();
                refreshList();
                if (!unchanged && savedDesign?.profile.dryStone)
                    ctx.notifyPlacement?.(appliedJunction ? 'T-junction saved. The branch is a separate editable wall.' : 'Wall and features saved.', 'ready', appliedJunction ? 4500 : 2500);
                say(
                    unchanged
                        ? 'Curve unchanged.'
                        : appliedJunction ? (cutJunction?'T-junction saved: the cut wall and branch are editable.':'T-junction saved: the original spline and branch are editable.')
                        : savedDesign?.profile.dryStone ? 'Dry-stone wall and gate changes saved · masonry fitted at export.'
                        : generates
                          ? generates === 'road'
                              ? 'Road applied with the selected material.'
                              : isWaterKind(generates)
                                ? (drawChoice(generates)?.label ?? 'Water bed') +
                                  ' applied: ' +
                                  (savedDesign.profile.waterMode === 'source' ? 'bed and bounded water generated.' : 'dry bed generated.')
                                : generates === 'palisade'
                                  ? (cedar ? 'Cedar rail fence and spline saved.' : stone ? 'Standing stones and spline saved.' : 'Palisade applied as editable grouped Things.')
                                  : 'Terrain paint applied; design intent retained.'
                          : isClosed
                            ? completedDraw
                                ? 'Shape applied. Select its outline to edit it again.'
                                : 'Shape applied. Edit the selected outline or choose New curve.'
                            : savedDesign
                              ? 'Design line saved; no terrain was painted.'
                              : 'Curve applied. Choose it from the list to edit it again.',
                );
            }
        } catch (err) {
            if (pending === version) {
                say(err.message);
                work?.fail(err.message);
            }
        } finally {
            if (pending === version) pending = null;
            if (pendingWallId === saved) {
                pendingWallId = null;
                ctx.selectSavedWall?.(id,Boolean(id&&wallMesh));
            }
            work?.clear();
            refreshDelete();
        }
    }
    refreshDelete();
    return {
        startDesign(category, layerId, profile, barrierType) {
            mode(true);
            const featureKind = category === 'structure' ? 'palisade' : category;
            if (placeableDraw(category)) placeableStyle.value = category === 'structure' ? 'stone' : 'wood';
            const local = profiles.get(featureKind, profile);
            design = {
                featureKind,
                layerId,
                profile: {
                    ...defaultDrawProfile(featureKind),
                    ...local,
                    ...(featureKind === 'lake' && local.depthPreset === undefined && local.depthPoints !== undefined
                        ? { depthPreset: 'bowl' }
                        : {}),
                },
            };
            if (waterfallDesign()) fallContext = currentFallContext();
            if (category === 'palisade' && barrierType === 'stone') {
                const stone = { barrier: true, ref: MENHIR_UPRIGHTS[0].ref, gap: 0.14 };
                design.profile.monolith = stone;
                showMonolithProfile(stone);
            }
            if (category === 'palisade' && barrierType === 'dry-stone') {
                delete design.profile.palisade;
                const value = defaults.get();
                design.profile.dryStone = value.profile;
                shapeKind = value.shape;
            }
            if (category === 'palisade' && barrierType === 'cedar') design.profile.cedarRail = true;
            if (category === 'palisade' && Object.hasOwn(MODULAR_BARRIERS, barrierType)) {
                const spans = MODULAR_BARRIERS[barrierType].spans;
                design.profile.modularBarrier = { style: barrierType, span: spans.includes(WATTLE_SPLINE_SPAN) ? WATTLE_SPLINE_SPAN : spans[0] };
                shapeKind = barrierType === 'wattle' ? WATTLE_SPLINE : 'road';
            }
            if (lakeDesign()) shapeKind = 'freeform';
            if (category === 'structure') shapeKind = 'circle';
            showProfile();
            redraw();
        },
        startShape() {
            mode(true);
            restoreShapePreferences();
            rememberShapeWidth();
        },
        get active() {
            return enabled && editing();
        },
        get wallOpen() { return enabled && !!dryStoneProfile(); },
        get savedWallId() { return enabled && dryStoneProfile() && id ? id : null; },
        get placingWallFeature() { return !!armedWallFeature; },
        armWallFeature,
        cancelWallFeature,
        editDesign(identity, profile) {
            if (!this.open(identity) || !design) return false;
            const before = draftSignature();
            design = { ...design, profile: { ...design.profile, ...profile } };
            showProfile();
            if (!autoSaved() || before !== draftSignature()) fitDraft();
            redraw();
            settlePalisade();
            return true;
        },
        open(identity, event) {
            if (auto.awaiting) return false;
            const record = sheet().paintCurves.find(c => c.id === identity);
            if (!record || !curveLayer(sheet(), record).visible || curveLayer(sheet(), record).locked) return false;
            mode(true);
            load(record);
            if (event && legacyCedarGuide) say('Cedar fence selected. Drag a rail or post to move the whole fence.');
            if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
                const hit = nearest(event);
                if (hit?.part === 'anchor') {
                    selected = hit.index;
                    redraw();
                }
            }
            return true;
        },
        canRegrabDrawFence(e) {
            return !!drawMode() && this.active && !e.shiftKey && !e.altKey && !ctx.picking() &&
                (cedarDesign() || ['wattle', 'wattle-left', 'wattle-right'].includes(modularProfile()?.style)) &&
                !hasDraft() && !(id && nearest(e));
        },
        openDrawFence(identity, e) {
            if (!this.canRegrabDrawFence(e) || !this.open(identity, e)) return false;
            // Cedar retains its authored guide and updates on release. Modular
            // stock keeps its explicit preview/apply workflow. Legacy Cedar
            // recovery still requires explicit replacement consent.
            if (!cedarDesign()) manualBarrierApply = true;
            redraw();
            return true;
        },
        // The hit was a native owned member, not an editable post or an authored handle.
        // Drag the saved guide; regenerate its owned stock on release.
        beginOwnedAngularFenceDrag(e, p) {
            if (!p || !this.active || !id || !cedarAngular() || e.shiftKey || e.altKey || ctx.picking() ||
                ctx.readOnly?.() || layerBlocked() || (ctx.connected && !ctx.connected()) || hasDraft()) return false;
            if (legacyCedarGuide) {
                const record=savedRecord(id);
                if (!record) return false;
                const actual=new Map(sheet().things.map(t=>[t.id,t]));
                drag={part:'legacy-cedar',pointerId:e.pointerId,start:{...p},x:e.clientX,y:e.clientY,record,
                    members:record.generation.members.map(({id})=>({
                        identity:'thing:'+id,expected:actual.has(id)?groupPose(actual.get(id)):null,
                    }))};
                canvas.tabIndex=-1;
                canvas.focus({preventScroll:true});
                return true;
            }
            beginWholeSplineDrag(e, p, capturePalisadeGesture(true));
            return true;
        },
        junctionGripAt(e) {
            if (!this.active || !id || pending || inserting || armedWallFeature || !dryStoneProfile()) return false;
            const part=nearest(e)?.part;
            return part==='t-cut-join' || part==='t-stub-direction';
        },
        savedBarrierHandleAt(e) {
            // Only a handle on the saved Barrier that is already open preempts
            // the Select spine/native marker; clicking any other object stays Select.
            if (!this.active || !id || !palisadeDesign() || pending) return false;
            const part = nearest(e)?.part;
            if (inserting) return part === 'dry-stone-gate';
            return part === 'wall-join-review' || part === 't-cut-join' || part === 't-stub-direction' || part === 'dry-stone-gate' || part === 'anchor' || part === 'incoming' || part === 'outgoing';
        },
        hit(e) {
            return enabled && editing() && (!!pending || auto.awaiting || inserting || extendFrom !== null || !!nearest(e));
        },
        removeSaved: removeRoad,
        down,
        doubleClick,
        removeContextNode(event) {
            const hit = nearest(event);
            if (hit?.part !== 'anchor') return false;
            selected = hit.index;
            refreshDelete();
            return removeSelectedNode();
        },
        move,
        selectMaterial,
        refreshDelete,
        get inserting() {
            return inserting;
        },
        leave() { stubHover=null;stubApproach=null; clearGhost(); },
        get awaiting() {
            return !!pending || auto.awaiting;
        },
        get hasPreview() {
            return hasDraft();
        },
        get dragging() {
            return !!drag;
        },
        release(e) {
            if (e?.pointerId !== undefined && drag?.pointerId !== e.pointerId) return;
            const finished = drag;
            drag = null;
            if(finished?.part==='legacy-cedar') {
                if(e?.type==='pointerup') void submitLegacyCedarMove(finished);
                else redraw();
                return;
            }
            const rejectedGate = finished?.part === 'dry-stone-gate' && finished.error;
            const rejectedStub = finished?.part === 't-stub-direction' && finished.error;
            if (finished?.before && ((e && e.type !== 'pointerup') || rejectedGate || rejectedStub)) {
                if (finished.part==='t-stub-direction' && loopBreakDraft)
                    Object.assign(loopBreakDraft,{stubBearing:finished.stubBearing,stubLength:finished.stubLength});
                ({
                    anchors,
                    design,
                    shapeKind,
                    selected,
                    selectedGateId,
                    palisadeGateReference,
                    palisadeFitFailure,
                    palisadeDragNotice,
                    palisadeNoticeSignature,
                } = finished.before);
                showProfile();
                redraw();
                if (rejectedGate && e?.type === 'pointerup') say(rejectedGate + ' Gate position unchanged.');
                if (rejectedStub && e?.type === 'pointerup') say(rejectedStub + ' T stub direction unchanged.');
                return;
            }
            refreshDelete();
            if (finished && dryStoneProfile()) redraw(finished);
            else if (finished) settlePalisade();
        },
        reset() {
            mode(false);
        },
        refresh() {
            if (enabled) {
                if (layerBlocked()) {
                    mode(false);
                    return;
                }
                auto.observe();
                if (id && (dryStoneProfile() || cedarAngular() || legacyCedarGuide) && !hasDraft() && !cullPreview) {
                    const current = savedRecord(id);
                    if (!current) {
                        mode(false);
                        return;
                    }
                    // Undo/Redo can cross the replacement boundary. Reload the
                    // entire saved record so the placement-only guard, controls
                    // and native preview all describe the same revision.
                    if (current.version !== base) {
                        const manualApply = manualBarrierApply;
                        load(current);
                        manualBarrierApply = manualApply;
                    }
                } else {
                    const current = autoSaved() && sheet().paintCurves.find(c => c.id === id);
                    if (current && !hasDraft() && current.version !== base) syncPalisade(current);
                }
                refreshList();
                redraw();
            }
        },
        key(e) {
            if(straightBayArmed&&bindings.is('cancel',e))return cancelStraightBay();
            if(straightBayArmed&&e.code==='Space'&&e.target===canvas&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
                if(!e.repeat)straightBayRotate.click();
                return true;
            }
            if (armedWallFeature && bindings.is('cancel', e)) return cancelWallFeature();
            if (!enabled || !editing()) {
                if (drawMode() && bindings.is('cancel', e)) return true;
                return false;
            }
            if (e.code==='Space' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.target===canvas &&
                !drag && !pending && (armedWallFeature===wallBreakChoice || isCorner(armedWallFeature) || loopBreakDraft?.stubId)) {
                if (e.repeat) return true;
                if (armedWallFeature===wallBreakChoice || isCorner(armedWallFeature)) {
                    stubMirrored=!stubMirrored;
                    if (stubHover) showWallPlacementGhost(stubHover.e,stubHover.p);
                } else {
                    const branch=stubDirectionPoints();
                    if (branch) {
                        const [root,tip]=branch;
                        loopBreakDraft.stubBearing=Math.atan2(root.y-tip.y,root.x-tip.x);
                        if (wallIncludesStub) removeWallMesh();
                        wallSignature='';wallReady=false;
                        redraw();
                    }
                }
                return true;
            }
            if ((pending || auto.awaiting) && (bindings.is('cancel', e) || bindings.is('confirm', e))) return true;
            if (cullPreview && bindings.is('cancel', e)) {
                $('paintCurveCullCancel').click();
                return true;
            }
            if (cullPreview && bindings.is('confirm', e)) return false;
            if (extendFrom !== null && bindings.is('cancel', e)) {
                extendFrom = null;
                clearGhost();
                refreshDelete();
                return true;
            }
            if (inserting && bindings.is('cancel', e)) {
                endInsertion();
                refreshDelete();
                return true;
            }
            if (bindings.is('selection.delete', e)) {
                if (
                    e.defaultPrevented ||
                    e.isComposing ||
                    textFocus(e) ||
                    e.target?.isContentEditable ||
                    e.target?.closest?.('#canvasChat') ||
                    document.querySelector?.('dialog[open]:not(#editorSettingsDialog)')
                )
                    return false;
                if (!e.repeat) removeRoad();
                return true;
            }
            if (!anchors.length) {
                if (drawMode() && bindings.is('cancel', e)) return true;
                return false;
            }
            if (bindings.is('curve.add', e) && !addNode.disabled) {
                if (e.repeat) return true;
                addNode.click();
                return true;
            }
            if (bindings.is('curve.remove', e) && !removeNode.disabled) {
                removeNode.click();
                return true;
            }
            if (bindings.is('confirm', e)) {
                if (anchors.length < minimum())
                    say(closed() ? 'A closed shape needs at least three anchors.' : 'Click a second anchor to apply the curve.');
                else commit(true);
                return true;
            }
            if (bindings.is('cancel', e)) {
                if (e.repeat) return true;
                // Cancelling the only point of a new stream must also leave Draw.
                if (drawMode() === 'stream' && !id && anchors.length === 1 && placementPresses.length === 1) {
                    finishDraw();
                    return true;
                }
                if (undoPlacement()) return true;
                if (drawMode()) return true;
                if (!pending && !auto.awaiting) {
                    if (design) mode(false);
                    else clear();
                }
                return true;
            }
            return false;
        },
    };
}
