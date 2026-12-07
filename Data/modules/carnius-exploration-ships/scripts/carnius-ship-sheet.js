const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const MODULE_ID = "carnius-exploration-ships";
const CREW_ROLE_KEYS = ["crew", "captain", "captainAux", "shipwright", "shipwrightAux", "artillerist", "artilleristAux"];
// An Auxiliary supports the role named by its key prefix; one per role, locked in Energy mode.
const AUXILIARY_ROLES = ["captainAux", "shipwrightAux", "artilleristAux"];
const CREW_ORDER = ["captain", "captainAux", "shipwright", "shipwrightAux", "artillerist", "artilleristAux", "crew"];
const isAuxiliary = member => AUXILIARY_ROLES.includes(member.role);
const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const ROLE_BY_GROUP = { captainActions: "captain", shipActions: "shipwright", weapons: "artillerist" };
const ACTION_GROUPS = {
  captainActions: { title: "Captain Actions", icon: "fa-anchor" },
  shipActions: { title: "Ship Actions", icon: "fa-gears" },
  weapons: { title: "Weapons", icon: "fa-crosshairs" }
};
// Modules and Facilities share one stored list (`ship.modules`); `kind` only decides which page shows an entry.
const MODULE_KINDS = {
  module: { label: "Module", plural: "Modules", icon: "fa-microchip", page: "modules", empty: "No modules configured." },
  facility: { label: "Facility", plural: "Facilities", icon: "fa-door-open", page: "facilities", empty: "No facilities configured." }
};
const SHEET_PAGES = ["overview", "crew", ...Object.keys(ACTION_GROUPS), ...Object.values(MODULE_KINDS).map(kind => kind.page), "inventory"];
const INVENTORY_ELEMENT = "dnd5e-inventory";
// Cargo and Supplies are native Items on the actor; their box is a flag on the Item (unflagged items count as cargo).
const INVENTORY_CATEGORIES = { cargo: { label: "Cargo" }, supplies: { label: "Supplies" } };
const DROP_ZONES = ".crew-section, .carnius-inventory .items-section[data-category], .prisoners-box";
const getInventoryCategory = item => (item.getFlag(MODULE_ID, "category") === "supplies" ? "supplies" : "cargo");
/**
 * Hull and Barrier share one card layout; `source` is the ship field, `fields` are [label, key] inputs.
 * Barrier is rare, so it is `compact`. Its data is still stored under the original `shields` key.
 */
const POOLS = {
  hull: {
    label: "Hull", icon: "fa-ship", source: "hp", ariaLabel: "Hull HP",
    fields: [["HP", "value"], ["Max", "max"], ["Temp", "temp"]],
    damageTitle: "Damage Hull (temporary HP is lost first)", repairTitle: "Repair Hull",
    states: { healthy: "Intact", damaged: "Damaged", critical: "Critical", destroyed: "Destroyed", none: "Not set" }
  },
  shields: {
    label: "Barrier", icon: "fa-shield-halved", source: "shields", ariaLabel: "Barrier", compact: true,
    fields: [["Barrier", "value"], ["Max", "max"]],
    damageTitle: "Damage Barrier", repairTitle: "Restore Barrier",
    states: { healthy: "Fully charged", damaged: "Reduced", critical: "Low", destroyed: "Down", none: "No barrier" }
  }
};
// [ship field, label, placeholder]
const DEFENCE_FIELDS = [
  ["resistances", "Resistances", "e.g. fire, necrotic"],
  ["immunities", "Immunities", "e.g. poison, psychic"],
  ["vulnerabilities", "Vulnerabilities", "e.g. lightning"],
  ["conditionImmunities", "Condition Immunities", "e.g. charmed, frightened"]
];

// formula / effect: [dialog label, default for new actions, icon]. `attack` adds Attack Bonus and Range.
const DURATION = ["Duration", "Until next turn", "fa-hourglass-half"];
const ACTION_TYPES = {
  attack: { label: "Attack", attack: true, formula: ["Damage Formula", "1d10", "fa-burst"], effect: ["Damage Type", "Force", ""] },
  heal: { label: "Healing", formula: ["Healing Formula", "1d8", "fa-heart-pulse"], target: "One ship system or ally" },
  movement: { label: "Movement", formula: ["Distance / Movement", "30 ft", "fa-route"], effect: ["Movement Type", "Normal", "fa-compass"] },
  repair: { label: "Repair", formula: ["Repair Formula", "1d6", "fa-screwdriver-wrench"], target: "Ship hull or system" },
  defense: { label: "Defense", formula: ["Defense Bonus", "+2 AC", "fa-shield-halved"], effect: DURATION },
  check: { label: "Ability Check", formula: ["Check Formula", "1d20", "fa-dice-d20"], effect: ["Ability / Skill", "", "fa-list-check"] },
  buff: { label: "Buff", formula: ["Effect Formula", "", "fa-wand-sparkles"], effect: DURATION },
  debuff: { label: "Debuff", formula: ["Effect Formula", "", "fa-wand-sparkles"], effect: DURATION },
  resource: { label: "Resource", formula: ["Resource Formula", "1", "fa-coins"], effect: ["Resource / Target", "", "fa-box"] },
  utility: { label: "Utility", formula: ["Effect / Roll Formula", "", "fa-calculator"], effect: ["Effect Type", "", "fa-tag"] }
};
const ACTION_TYPE_LABELS = Object.fromEntries(Object.entries(ACTION_TYPES).map(([key, type]) => [key, type.label]));

class CarniusShipSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["carnius-exploration-ships", "dnd5e", "sheet", "actor", "vehicle"],
    position: { width: 760, height: 780 },
    window: { resizable: true },
    form: {
      submitOnChange: false,
      closeOnSubmit: false
    },
    // Click handling is delegated by ApplicationV2 and bound once; `this` is the sheet.
    actions: {
      changeImage() { return this._changeImage(); },
      toggleImageMode() { return this._toggleImageMode(); },
      syncToken() { return this._syncToken(); },
      addCrew() { return this._editCrew(); },
      removeCrew(event, target) { return this._removeCrew(target.dataset.crewId); },
      editCrew(event, target) { return this._editCrew(target.dataset.crewId); },
      openCrew(event, target) { return this._openLinkedActor(this._ship().crew, target.dataset.crewId); },
      addPrisoner() { return this._editPrisoner(); },
      editPrisoner(event, target) { return this._editPrisoner(target.dataset.prisonerId); },
      removePrisoner(event, target) { return this._removePrisoner(target.dataset.prisonerId); },
      openPrisoner(event, target) { return this._openLinkedActor(this._ship().prisoners, target.dataset.prisonerId); },
      createItem(event, target) { return this._createInventoryItem(target.closest("[data-category]")?.dataset.category); },
      toggleInventoryEdit() { return this._toggleInventoryEdit(); },
      setCrewMode(event, target) { return this._toggleCrewMode(target.dataset.crewId); },
      resetEnergy() { return this._resetEnergy(); },
      addAction(event, target) { return this._editAction(target.dataset.group); },
      removeAction(event, target) { return this._removeAction(target.dataset.group, target.dataset.actionId); },
      editAction(event, target) { return this._editAction(target.dataset.group, target.dataset.actionId); },
      useAction(event, target) { return this._useAction(target.dataset.group, target.dataset.actionId); },
      addModule(event, target) { return this._addModule(null, target.dataset.kind); },
      editModule(event, target) { return this._editModule(target.dataset.moduleId); },
      damageModule(event, target) { return this._adjustModule(target.dataset.moduleId, false); },
      repairModule(event, target) { return this._adjustModule(target.dataset.moduleId, true); },
      removeModule(event, target) { return this._removeModule(target.dataset.moduleId); },
      adjustCharges(event, target) { return this._adjustCharges(target.dataset.moduleId, target.dataset.delta); },
      togglePower(event, target) { return this._toggleModulePower(target.dataset.moduleId); },
      damagePool(event, target) { return this._adjustPool(target.dataset.pool, false); },
      repairPool(event, target) { return this._adjustPool(target.dataset.pool, true); },
      showPage(event, target) { return this._showPage(target.dataset.page); }
    }
  };

  /** Page currently shown; kept across re-renders. */
  _activePage = "overview";

  /** Which header image is shown and edited: "portrait" (sheet image) or "token". */
  _imageMode = "portrait";

  /** Same lock as the dnd5e sheets: inventory rows only show edit and delete controls while unlocked. */
  _inventoryEditing = false;

  /** Advantage state for the ship: 1 = normal, 2 = advantage, 0 = disadvantage. */
  _advantagestate = 1;

  /** Read by the dnd5e inventory element to remember which rows are expanded. */
  expandedSections = new Map();

  static PARTS = {
    sheet: {
      template: "modules/carnius-exploration-ships/templates/ship-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    parts.sheet.templates ??= [];
    parts.sheet.templates.push(
      "systems/dnd5e/templates/inventory/inventory.hbs",
      "systems/dnd5e/templates/inventory/activity.hbs",
      ...customElements.get(INVENTORY_ELEMENT).templates
    );
    return parts;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const ship = await this._prepareCrewLinks(foundry.utils.mergeObject({
      armorClass: 10,
      hp: { value: 0, max: 0, temp: 0 },
      speed: 0,
      shields: { value: 0, max: 0 },
      resistances: "",
      immunities: "",
      vulnerabilities: "",
      conditionImmunities: "",
      energy: { value: null },
      modules: [],
      crew: [],
      prisoners: [],
      captainActions: [],
      shipActions: [],
      weapons: []
    }, this._ship(), { inplace: false }));
    context.ship = ship;
    ship.prisoners = await this._preparePrisoners(ship.prisoners);
    await this._prepareInventory(context);
    context.actorName = this.actor.name;
    const token = this._imageMode === "token";
    const src = (token ? this.actor.prototypeToken.texture.src : this.actor.img) || "icons/svg/mystery-man.svg";
    context.portrait = {
      src,
      isVideo: foundry.helpers.media.VideoHelper.hasVideoExtension(src),
      label: token ? "Token" : "Portrait",
      title: token ? "token image" : "sheet image"
    };
    context.activePage = this._activePage;
    context.pools = Object.keys(POOLS).map(kind => preparePool(kind, ship));
    context.defences = DEFENCE_FIELDS.map(([field, label, placeholder]) => ({ field, label, placeholder, value: ship[field] }));

    // One pass over the crew: role holders, role counts and energy totals.
    const crewCounts = Object.fromEntries(CREW_ROLE_KEYS.map(key => [key, 0]));
    const roleHolders = {};
    let energyGross = 0;
    let somaticCrewCount = 0;
    for (const member of ship.crew) {
      crewCounts[member.role] += 1;
      roleHolders[member.role] ??= member;
      if (member.mode === "energy" && !member.isAuxiliary) energyGross += getCrewEnergyContribution(member.rating);
      else if (member.mode === "somatic") somaticCrewCount += 1;
    }

    const modulesById = new Map();
    ship.modules = (ship.modules ?? []).map(module => {
      const prepared = prepareModule(module, ship.armorClass);
      modulesById.set(prepared.id, prepared);
      return prepared;
    });
    context.modulePages = Object.entries(MODULE_KINDS).map(([kind, definition]) => ({
      kind, ...definition, items: ship.modules.filter(module => module.kind === kind)
    }));

    // Net maximum = crew Energy + generation - drain, counting only enabled, intact modules.
    const energyDrain = getPowerDrain(ship.modules);
    const energyGeneration = getPowerOutput(ship.modules);
    const energyMax = Math.max(0, energyGross + energyGeneration - energyDrain);

    const roles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;

    // Somatic crew act on one weapon or the whole ship: the Captain and Shipwright always the ship,
    // the Artillerist always a weapon (the first when none is chosen), generic crew either.
    const weapons = ship.weapons ?? [];
    const weaponOptions = weapons.map(action => ({ value: action.id, label: action.name }));
    const somaticCrew = [];
    for (const member of ship.crew) {
      if (member.mode !== "somatic") continue;
      const wholeShipOnly = member.role === "captain" || member.role === "shipwright";
      member.somaticTarget = resolveSomaticTarget(member, weapons);
      const options = member.role === "artillerist" ? weaponOptions : [{ value: "", label: "Whole ship" }, ...weaponOptions];
      member.targetOptions = wholeShipOnly ? [] : options.map(option => ({ ...option, selected: option.value === member.somaticTarget }));
      member.targetLabel = member.targetOptions.find(option => option.selected)?.label ?? "";
      if (member.somaticFunction?.trim()) somaticCrew.push(member);
    }
    context.shipSomatics = somaticCrew.filter(member => !member.somaticTarget && member.role !== "artillerist");

    context.actionGroups = {};
    context.roleSummary = [];
    for (const [key, definition] of Object.entries(ACTION_GROUPS)) {
      const role = ROLE_BY_GROUP[key];
      const holder = roleHolders[role] ?? null;
      const crewed = holder !== null;
      const auxBonus = Math.floor((roleHolders[`${role}Aux`]?.energyContribution ?? 0) / 2);
      const crewParts = [...(holder?.rollBonuses ?? []), ...(auxBonus ? [{ value: auxBonus, label: "Auxiliary" }] : [])];

      ship[key] = (ship[key] ?? []).map(action => {
        const module = action.moduleId ? modulesById.get(action.moduleId) : null;
        const status = module?.destroyed || module?.offline ? "disabled" : module?.automated ? "automated" : crewed ? "ready" : "uncrewed";
        const actionType = normalizeActionType(action);
        return {
          ...action,
          typeLabel: ACTION_TYPE_LABELS[actionType] ?? ACTION_TYPE_LABELS.utility,
          facts: getActionFacts(action, actionType, crewParts),
          description: String(action.description ?? "").trim(),
          somatics: key === "weapons" ? somaticCrew.filter(member => member.somaticTarget === action.id).map(member => ({ name: member.name, text: member.somaticFunction })) : [],
          moduleName: action.moduleId ? (module?.name || "Unknown Module") : "",
          moduleDestroyed: module?.destroyed ?? false,
          moduleOffline: module?.offline ?? false,
          status,
          statusChip: {
            automated: { state: "automated", icon: "fa-robot", text: "Automated" },
            uncrewed: { state: "uncrewed", icon: "fa-user-slash", text: `Needs ${roles[role].label}` },
            disabled: { state: "destroyed", icon: "fa-skull", text: "Disabled" }
          }[status] ?? null
        };
      });

      context.actionGroups[key] = { key, ...definition, role, roleLabel: roles[role].label, roleAssigned: crewed, roleHolderName: holder?.name ?? "" };
      context.roleSummary.push({ label: roles[role].label, icon: definition.icon, count: crewCounts[role], assigned: crewed });
    }

    context.tabs = [
      { key: "overview", title: "Overview", icon: "fa-heart-pulse" },
      { key: "crew", title: "Crew", icon: "fa-users" },
      ...Object.values(context.actionGroups).map(group => ({
        key: group.key, title: group.title, icon: group.icon,
        warning: group.roleAssigned ? "" : `Uncrewed: requires ${group.roleLabel}`
      })),
      ...context.modulePages.map(page => ({ key: page.page, title: page.plural, icon: page.icon })),
      { key: "inventory", title: "Inventory", icon: "fa-boxes-stacked" }
    ].map(tab => ({ ...tab, active: tab.key === this._activePage }));

    const storedEnergy = ship.energy?.value;
    const energyValue = storedEnergy == null ? energyMax : Math.max(0, Math.min(Number(storedEnergy) || 0, energyMax));
    ship.energy = { value: energyValue };

    context.energyMax = energyMax;
    context.energyGross = energyGross;
    context.energyDrain = energyDrain;
    context.energyGeneration = energyGeneration;
    context.somaticCrewCount = somaticCrewCount;
    context.energyState = energyMax <= 0 ? (energyGross + energyGeneration > 0 ? "empty" : "none") : energyValue <= 0 ? "empty" : energyValue < energyMax ? "partial" : "full";
    context.crewRoles = roles;
    context.crewCounts = crewCounts;

    return context;
  }

  async _prepareCrewLinks(ship) {
    const roles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;
    const crew = await Promise.all((ship.crew ?? []).map(async member => {
      const role = CREW_ROLE_KEYS.includes(member.role) ? member.role : "crew";
      const prepared = {
        ...member,
        rating: Number(member.rating) || 0,
        role,
        roleIcon: roles[role].icon,
        ability: member.ability || "wis",
        somaticFunction: String(member.somaticFunction ?? "").trim(),
        linked: Boolean(member.actorUuid),
        missing: false
      };
      const actor = prepared.linked ? await fromUuid(prepared.actorUuid) : null;
      if (prepared.linked && !actor) prepared.missing = true;
      else if (actor) Object.assign(prepared, { name: actor.name, img: actor.img, rating: getActorRating(actor, prepared.rating), actorType: actor.type });
      prepared.mode = getCrewMode(prepared);
      prepared.isAuxiliary = isAuxiliary(prepared);
      prepared.isSpecialist = prepared.role !== "crew" && !prepared.isAuxiliary;
      prepared.fixedMode = prepared.isSpecialist;
      prepared.roleLabel = roles[role].label;
      prepared.energyContribution = getCrewEnergyContribution(prepared.rating);
      prepared.auxBonus = prepared.isAuxiliary ? Math.floor(prepared.energyContribution / 2) : 0;
      prepared.rollBonuses = getRollBonuses(prepared, actor);
      return prepared;
    }));
    crew.sort((a, b) => CREW_ORDER.indexOf(a.role) - CREW_ORDER.indexOf(b.role));
    return { ...ship, crew };
  }

  async _preparePrisoners(prisoners = []) {
    return Promise.all(prisoners.map(async prisoner => {
      const actor = prisoner.actorUuid ? await fromUuid(prisoner.actorUuid) : null;
      return {
        ...prisoner,
        name: actor?.name ?? prisoner.name,
        img: actor?.img ?? prisoner.img ?? "",
        actorType: actor?.type ?? "",
        linked: Boolean(prisoner.actorUuid),
        missing: Boolean(prisoner.actorUuid) && !actor,
        notes: String(prisoner.notes ?? "").trim()
      };
    }));
  }

  /** The actor's physical top-level items, in manual sort order. */
  _inventoryItems() {
    const items = this.actor.items;
    return items.filter(item => "quantity" in item.system && !items.has(item.system.container)).sort((a, b) => a.sort - b.sort);
  }

  /**
   * Builds the context the native dnd5e inventory element renders from. Item rows are prepared by the
   * dnd5e actor sheet's own methods, so rows, columns and controls match its inventory tab.
   */
  async _prepareInventory(context) {
    const Inventory = customElements.get(INVENTORY_ELEMENT);
    const native = Object.create(dnd5e.applications.actor.CharacterActorSheet.prototype, {
      document: { value: this.actor },
      _concentration: { value: this.actor.concentration },
      expandedSections: { value: this.expandedSections }
    });

    const items = this._inventoryItems();
    const itemContext = {};
    await Promise.all(items.map(async item => {
      const ctx = itemContext[item.id] = { clickAction: "use", groups: {}, dataset: {} };
      native._prepareItem(item, ctx);
      await native._prepareItemPhysical(item, ctx);
      ctx.isExpanded = this.expandedSections.get(item.id) === true;
      if (ctx.isExpanded) ctx.expanded = await item.getChatData({ secrets: this.actor.isOwner });

      if (item.type === "container") {
        ctx.capacity = await item.system.computeCapacity();
        ctx.capacity.maxLabel = Number.isFinite(ctx.capacity.max) ? ctx.capacity.max : "&infin;";
        ctx.columns = Inventory.mapColumns(["capacity", "controls"]);
        ctx.clickAction = "view";
      }
    }));

    context.sections = Inventory.prepareSections(Object.entries(INVENTORY_CATEGORIES).map(([id, { label }], order) => ({
      id, label, order, minWidth: 250,
      columns: ["price", "weight", "quantity", "charges", "controls"],
      dataset: { category: id },
      items: items.filter(item => getInventoryCategory(item) === id)
    })));
    context.itemContext = itemContext;
    context.elements = { inventory: INVENTORY_ELEMENT };
    context.config = CONFIG.DND5E;
    context.owner = this.actor.isOwner;
    context.rollableClass = this.isEditable ? "rollable" : "";
    context.inventoryEditing = this.isEditable && this._inventoryEditing;
    context.editable = context.inventoryEditing;
    context.locked = !context.inventoryEditing;
  }

  _canDragDrop(selector) {
    return this.isEditable;
  }

  async _onDrop(event) {
    event.preventDefault();
    if (event._carniusHandled) return;
    event._carniusHandled = true;

    const zone = event.target.closest?.(DROP_ZONES);
    if (!zone) return;

    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
    } catch (error) {
      return;
    }

    if (zone.matches(".crew-section")) return this._dropCrew(data);
    if (zone.matches(".prisoners-box")) return this._dropPrisoner(data);
    return this._dropInventory(event, data, zone.dataset.category);
  }

  /** Resolves a dropped Actor for `usage` ("assigned as crew"), warning when it cannot be used. */
  async _getDroppedActor(data, usage) {
    if (data.type !== "Actor") {
      ui.notifications.warn(`Only Actors can be ${usage}.`);
      return null;
    }
    const actor = await fromUuid(data.uuid);
    if (actor && !["character", "npc"].includes(actor.type)) {
      ui.notifications.warn(`Only player characters and NPCs can be ${usage}.`);
      return null;
    }
    return actor;
  }

  async _dropCrew(data) {
    const actor = await this._getDroppedActor(data, "assigned as crew");
    if (!actor) return;

    await this._updateShip(ship => {
      ship.crew ??= [];
      const alreadyAssigned = ship.crew.some(member => member.actorUuid === actor.uuid);
      if (alreadyAssigned) {
        ui.notifications.info(`${actor.name} is already assigned to this ship.`);
        return;
      }
      ship.crew.push({
        id: foundry.utils.randomID(),
        actorUuid: actor.uuid,
        name: actor.name,
        img: actor.img,
        role: "crew",
        mode: "energy",
        linked: true
      });
    });
  }

  async _dropPrisoner(data) {
    const actor = await this._getDroppedActor(data, "held as prisoners");
    if (!actor) return;

    await this._updateShip(ship => {
      ship.prisoners ??= [];
      if (ship.prisoners.some(prisoner => prisoner.actorUuid === actor.uuid)) {
        ui.notifications.info(`${actor.name} is already held on this ship.`);
        return;
      }
      ship.prisoners.push({ id: foundry.utils.randomID(), actorUuid: actor.uuid, name: actor.name, img: actor.img, notes: "" });
    });
  }

  /** Drops Items (or an Item folder) into a box: owned items move and re-sort, anything else is copied in natively. */
  async _dropInventory(event, data, category) {
    if (!this.actor.isOwner) return;

    let items;
    if (data.type === "Item") items = [await Item.implementation.fromDropData(data)];
    else if (data.type === "Folder") {
      const folder = await Folder.implementation.fromDropData(data);
      if (folder?.type !== "Item") return;
      items = await Promise.all(folder.contents.map(item => (item instanceof Item ? item : fromUuid(item.uuid))));
    } else return ui.notifications.warn("Only Items can be added to the inventory.");

    const physical = items.filter(item => item && "quantity" in item.system);
    if (physical.length < items.length) ui.notifications.warn("Only physical items can be added to the inventory.");

    const owned = physical.filter(item => item.parent === this.actor);
    if (owned.length) {
      const updates = owned.map(item => ({
        _id: item.id,
        [`flags.${MODULE_ID}.category`]: category,
        "flags.dnd5e.vehicleCargo": true,
        ...(item.system.container ? { "system.container": null } : {})
      }));

      const target = this.actor.items.get(event.target.closest("[data-item-id]")?.dataset.itemId);
      if (owned.length === 1 && target && target !== owned[0]) {
        const siblings = this._inventoryItems().filter(item => getInventoryCategory(item) === category && item !== owned[0]);
        for (const { target: sibling, update } of foundry.utils.performIntegerSort(owned[0], { target, siblings })) {
          const entry = updates.find(candidate => candidate._id === sibling.id) ?? updates[updates.push({ _id: sibling.id }) - 1];
          Object.assign(entry, update);
        }
      }
      await this.actor.updateEmbeddedDocuments("Item", updates);
    }

    const incoming = physical.filter(item => item.parent !== this.actor);
    if (incoming.length) {
      const Item5e = CONFIG.Item.documentClass;
      const toCreate = await Item5e.createWithContents(incoming, {
        transformFirst: item => {
          const itemData = item instanceof foundry.abstract.Document ? item.toObject() : item;
          for (const key of ["attuned", "equipped", "prepared"]) foundry.utils.deleteProperty(itemData.system, key);
          foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.category`, category);
          foundry.utils.setProperty(itemData, "flags.dnd5e.vehicleCargo", true);
          return itemData;
        }
      });
      await Item5e.createDocuments(toCreate, { parent: this.actor, keepId: true });
    }
  }

  _createInventoryItem(category) {
    if (!this.isEditable || !(category in INVENTORY_CATEGORIES)) return;
    const types = Object.entries(CONFIG.Item.dataModels)
      .filter(([type, model]) => ("inventorySection" in model) && (type !== "backpack"))
      .map(([type]) => type);
    return Item.implementation.createDialog(
      { flags: { [MODULE_ID]: { category }, dnd5e: { vehicleCargo: true } } },
      { parent: this.actor, types }
    );
  }

  _toggleInventoryEdit() {
    this._inventoryEditing = !this._inventoryEditing;
    return this.render();
  }

  _onItemDragStart(event) {
    const row = event.target.closest?.(".carnius-inventory [data-item-id] > .item-row");
    const item = this.actor.items.get(row?.parentElement.dataset.itemId);
    if (!item) return;
    game.tooltip.deactivate();
    event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData()));
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const root = this.element;

    // Delegated listeners are bound once on the persistent window element;
    // part re-renders only replace the inner DOM, so nothing is rebound per render.
    const zoneOf = event => event.target.closest?.(DROP_ZONES);
    root.addEventListener("change", event => this._onSheetChange(event));
    root.addEventListener("dragstart", event => this._onItemDragStart(event));
    root.addEventListener("dragenter", event => {
      const zone = zoneOf(event);
      if (!zone) return;
      event.preventDefault();
      zone.classList.add("drag-over");
    });
    root.addEventListener("dragover", event => {
      if (!zoneOf(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    root.addEventListener("dragleave", event => {
      const zone = zoneOf(event);
      if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("drag-over");
    });
    root.addEventListener("drop", event => {
      const zone = zoneOf(event);
      if (!zone) return;
      zone.classList.remove("drag-over");
      this._onDrop(event);
    });
  }

  _onRender(context, options) {
    super._onRender(context, options);

    // Same pattern as the dnd5e spellbook: extra controls are added to the native section headers.
    for (const row of this.element.querySelectorAll(".carnius-inventory .item-row.draggable")) row.draggable = true;
    if (this.isEditable) {
      for (const header of this.element.querySelectorAll(".carnius-inventory .items-header")) {
        header.insertAdjacentHTML("beforeend", '<button type="button" class="unbutton config-button" data-action="createItem" data-tooltip="Create Item" aria-label="Create Item"><i class="fa-solid fa-plus" inert></i></button>');
      }
    }

    if (this.isEditable) return;
    const controls = this.element.querySelectorAll(".carnius-ship-sheet :is(input, select, textarea, button:not(.linked-name, .sheet-tab, .always-interactive))");
    for (const control of controls) control.disabled = true;
  }

  async _onSheetChange(event) {
    const input = event.target;
    if (!(input instanceof HTMLElement) || !this.isEditable) return;
    const data = input.dataset;

    if (data.crewTarget) {
      return this._updateShip(ship => {
        const member = byId(ship.crew, data.crewTarget);
        if (member) member.somaticTarget = input.value;
      });
    }
    if (data.field) {
      const number = input.valueAsNumber;
      const value = input.type === "number" ? (Number.isFinite(number) ? number : 0) : input.value;
      return this.actor.update({ [`flags.${MODULE_ID}.ship.${data.field}`]: value });
    }
    if ("actorName" in data) {
      const name = input.value.trim();
      return name ? this.actor.update({ name }) : this.render();
    }
  }

  /** The header image shows either the sheet image or the prototype token image; clicking it edits that one. */
  _changeImage() {
    if (!this.isEditable) return;
    const token = this._imageMode === "token";
    return new foundry.applications.apps.FilePicker.implementation({
      type: token ? "imagevideo" : "image",
      current: token ? this.actor.prototypeToken.texture.src : this.actor.img,
      callback: path => this.actor.update(token ? { "prototypeToken.texture.src": path } : { img: path })
    }).render({ force: true });
  }

  /** Copies the ship's current name to the default token, which Foundry does not do on rename. */
  async _syncToken() {
    if (!this.isEditable) return;
    await this.actor.update({ "prototypeToken.name": this.actor.name });
    ui.notifications.info(`Default token name set to "${this.actor.name}".`);
  }

  _toggleImageMode() {
    this._imageMode = this._imageMode === "token" ? "portrait" : "token";
    return this.render();
  }

  _ship() {
    return this.actor.getFlag(MODULE_ID, "ship") ?? {};
  }

  async _updateShip(mutator) {
    const ship = foundry.utils.deepClone(this._ship());
    await mutator(ship);
    await this.actor.setFlag(MODULE_ID, "ship", ship);
  }

  /** Add Crew and Edit Crew share one dialog; `existing` pre-fills it. Resolves with the new fields, or null. */
  async _promptCrew(existing = null) {
    const actors = game.actors
      .filter(actor => ["character", "npc"].includes(actor.type))
      .sort((a, b) => a.name.localeCompare(b.name));
    const roles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;
    const linked = existing?.actorUuid ? fromUuidSync(existing.actorUuid, { strict: false }) : null;
    const weapons = this._ship().weapons ?? [];

    const form = await promptForm({
      title: existing ? "Edit Crew" : "Add Crew",
      label: existing ? "Save Crew" : "Add Crew",
      content: [
        selectField("Linked Actor", "actorUuid", [["", "Custom crew record"], ...actors.map(actor => [actor.uuid, actor.name])], existing?.actorUuid ?? ""),
        inputField("Name", "name", linked?.name ?? existing?.name),
        selectField("Role", "role", CREW_ROLE_KEYS.map(key => [key, roles[key].label]), existing?.role),
        selectField("Specialist Stat", "ability", ABILITY_KEYS.map(key => [key, key.toUpperCase()]), existing?.ability ?? "wis"),
        selectField("Mode (generic crew)", "mode", [["energy", "Energy"], ["somatic", "Somatic"]], existing ? getCrewMode(existing) : undefined),
        selectField("Somatic Target (Artillerist or generic crew)", "somaticTarget", [["", "Whole ship"], ...weapons.map(action => [action.id, action.name])], existing ? resolveSomaticTarget(existing, weapons) : ""),
        inputField("CR / Level", "rating", linked ? getActorRating(linked, existing.rating) : existing?.rating ?? 1, { type: "number", attrs: 'min="0" step="0.25"' }),
        textareaField("Somatic Function", "somaticFunction", existing?.somaticFunction, 'rows="3" placeholder="What does this crew member do in Somatic mode?"')
      ].join("")
    });
    if (!form) return null;

    const member = {
      actorUuid: form.actorUuid || "",
      name: (form.name ?? "").trim(),
      role: CREW_ROLE_KEYS.includes(form.role) ? form.role : "crew",
      ability: ABILITY_KEYS.includes(form.ability) ? form.ability : "wis",
      mode: form.mode === "somatic" ? "somatic" : "energy",
      somaticTarget: form.somaticTarget || "",
      rating: Math.max(0, Number(form.rating) || 0),
      somaticFunction: (form.somaticFunction ?? "").trim(),
      img: ""
    };
    // A specialist is always Somatic, so the form choice is ignored and the stored mode kept for if they return to generic crew.
    if (member.role !== "crew") member.mode = existing?.mode === "somatic" ? "somatic" : "energy";
    if (member.actorUuid) {
      const actor = await fromUuid(member.actorUuid);
      if (actor) Object.assign(member, { name: member.name || actor.name, img: actor.img, actorUuid: actor.uuid });
    }
    if (!member.name) {
      ui.notifications.warn("Enter a crew name or select an actor.");
      return null;
    }
    return member;
  }

  /** Adds a crew member, or edits the one with `id`. */
  async _editCrew(id = null) {
    const existing = id ? byId(this._ship().crew, id) : null;
    if (id && !existing) return;

    const member = await this._promptCrew(existing);
    if (!member) return;

    await this._updateShip(ship => {
      const crew = (ship.crew ??= []);
      const target = id ? byId(crew, id) : null;
      if (id && !target) return;
      if (member.actorUuid && crew.some(entry => entry.id !== id && entry.actorUuid === member.actorUuid)) {
        ui.notifications.info(`${member.name} is already assigned to this ship.`);
        return;
      }
      claimRole(crew, member.role, id);
      // Keep the stored portrait for custom records; linked actors supply their own.
      if (target) Object.assign(target, member, { img: member.img || (member.actorUuid ? "" : target.img ?? "") });
      else crew.push({ id: foundry.utils.randomID(), ...member });
    });
  }

  async _removeCrew(id) {
    if (!await confirmRemoval("Crew", byId(this._ship().crew, id)?.name)) return;
    await this._updateShip(ship => { ship.crew = (ship.crew ?? []).filter(member => member.id !== id); });
  }

  async _toggleCrewMode(id) {
    if (!id) return;
    await this._updateShip(ship => {
      const member = byId(ship.crew, id);
      if (!member || (member.role !== "crew" && CREW_ROLE_KEYS.includes(member.role))) return;
      member.mode = getCrewMode(member) === "energy" ? "somatic" : "energy";
    });
  }

  async _resetEnergy() {
    const ship = this._ship();
    const { max } = await getShipEnergy(ship);
    await this.actor.update({ [`flags.${MODULE_ID}.ship.energy`]: { value: max } });
  }

  /** Adds an action to `group`, or edits the one with `id`. */
  async _editAction(group, id = null) {
    const existing = id ? byId(this._ship()[group], id) : null;
    if (id && !existing) return;

    let actionType;
    if (existing) actionType = normalizeActionType(existing);
    else {
      const form = await promptForm({
        title: "Choose Action Type",
        label: "Configure",
        content: selectField("Action Type", "actionType", Object.entries(ACTION_TYPE_LABELS))
      });
      actionType = form?.actionType;
      if (!(actionType in ACTION_TYPE_LABELS)) return;
    }

    const result = await this._configureTypedAction(actionType, existing);
    if (!result?.name) return;

    await this._updateShip(ship => {
      const list = (ship[group] ??= []);
      const index = id ? list.findIndex(entry => entry.id === id) : -1;
      if (id && index < 0) return;
      const action = { id: id ?? foundry.utils.randomID(), actionType, ...result };
      if (index >= 0) list[index] = action;
      else list.push(action);
    });
  }

  async _configureTypedAction(actionType, existing = null) {
    const ship = this._ship();
    const type = ACTION_TYPES[actionType] ?? ACTION_TYPES.utility;
    const moduleOptions = [
      ["", "No Module"],
      ...(ship.modules ?? []).map(module => [module.id, module.kind === "facility" ? `${module.name} (Facility)` : module.name]),
      ["__create__", "Create Custom Module..."]
    ];

    // Editing keeps stored values (including legacy `damage` / `damageType`); new actions get defaults.
    const initial = (name, fallback) => {
      if (!existing) return fallback;
      if (name === "formula") return existing.formula || existing.damage || "";
      if (name === "effectType") return existing.effectType || existing.damageType || "";
      if (name === "attackBonus") return existing.attackBonus ?? 0;
      return existing[name] ?? "";
    };
    const crewHint = "Adds the role holder's modifiers (stat, Proficiency or Energy).";
    const typeFields = [
      type.attack && inputField("Attack Bonus", "attackBonus", initial("attackBonus", 0), { type: "number" }),
      type.attack && checkField("Add Crew Modifiers to Attack Roll", "crewAttack", usesCrewBonus(existing ?? {}, actionType, "attack"), crewHint),
      type.formula && inputField(type.formula[0], "formula", initial("formula", type.formula[1])),
      type.formula && checkField(`Add Crew Modifiers to ${type.formula[0]}`, "crewFormula", usesCrewBonus(existing ?? {}, actionType, "formula"), crewHint),
      type.effect && inputField(type.effect[0], "effectType", initial("effectType", type.effect[1])),
      type.attack && inputField("Range", "range", initial("range", ""), { attrs: 'placeholder="120 ft"' })
    ];

    const form = await promptForm({
      title: `Configure ${type.label} Action`,
      label: existing ? "Save Action" : "Add Action",
      content: [
        inputField("Name", "name", existing?.name),
        inputField("Energy Cost", "cost", existing?.cost ?? 1, { type: "number", attrs: 'min="0"' }),
        ...typeFields,
        inputField("Target", "target", existing ? existing.target : (type.target ?? "")),
        textareaField("Description (optional)", "description", existing?.description, 'rows="3" placeholder="A short blurb shown on the action card"'),
        selectField("Required Module", "moduleId", moduleOptions, existing?.moduleId ?? "")
      ].filter(Boolean).join("")
    });
    if (!form) return null;

    const text = name => (form[name] ?? "").trim();
    const result = {
      name: text("name"),
      cost: Math.max(0, Number(form.cost) || 0),
      formula: text("formula"),
      attackBonus: Number(form.attackBonus) || 0,
      crewAttack: form.crewAttack === "on",
      crewFormula: form.crewFormula === "on",
      effectType: text("effectType"),
      target: text("target"),
      range: text("range"),
      description: text("description"),
      moduleId: form.moduleId || null
    };

    if (result.moduleId === "__create__") {
      const newModuleId = foundry.utils.randomID();
      const created = await this._createLinkedModule(newModuleId);
      result.moduleId = created ? newModuleId : null;
    }

    return result;
  }

  async _removeAction(group, id) {
    if (!await confirmRemoval("Action", byId(this._ship()[group], id)?.name)) return;
    await this._updateShip(ship => {
      ship[group] = (ship[group] ?? []).filter(action => action.id !== id);
    });
  }

  async _useAction(group, id) {
    // A second click while the first is still resolving would read stale energy.
    if (this._actionInProgress) return;
    this._actionInProgress = true;
    try {
      await this._executeAction(group, id);
    } catch (error) {
      console.error(`${MODULE_ID} | Failed to use action`, error);
      ui.notifications.error("The action could not be completed. See the console for details.");
    } finally {
      this._actionInProgress = false;
    }
  }

  async _executeAction(group, id) {
    const ship = this._ship();
    const action = byId(ship[group], id);
    if (!action) return ui.notifications.warn("This action could not be found.");

    const crew = ship.crew ?? [];
    const linkedModule = action.moduleId ? byId(ship.modules, action.moduleId) : null;
    if (linkedModule && isModuleDestroyed(linkedModule)) {
      return ui.notifications.warn(`${action.name} is disabled because ${linkedModule.name} is destroyed.`);
    }
    if (linkedModule?.enabled === false) {
      return ui.notifications.warn(`${action.name} is disabled because ${linkedModule.name} is switched off.`);
    }

    // Energy is only resolved (and linked actors only fetched) when the action actually costs something.
    const cost = Math.max(0, Number(action.cost) || 0);
    let remainingEnergy = null;
    if (cost > 0) {
      const { max: energyMax } = await getShipEnergy(ship);
      const stored = ship.energy?.value;
      const available = stored == null ? energyMax : Math.max(0, Math.min(Number(stored) || 0, energyMax));
      if (cost > available) {
        return ui.notifications.warn(`${action.name} requires ${cost} Energy; the ship has ${available}.`);
      }
      remainingEnergy = available - cost;
    }

    const requiredRole = ROLE_BY_GROUP[group];
    const hasRequiredCrew = crew.some(member => member.role === requiredRole);
    if (requiredRole && !hasRequiredCrew && linkedModule?.automated !== true) {
      const choice = await foundry.applications.api.DialogV2.wait({
        window: { title: `${action.name} — Crew Requirement` },
        content: `<p>No <strong>${CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles[requiredRole]?.label ?? requiredRole}</strong> is assigned.</p><p>Enforce the crew requirement or bypass it for this use?</p>`,
        buttons: [
          { action: "cancel", label: "Enforce — Cancel", icon: "fas fa-ban", default: true },
          { action: "bypass", label: "Use with Bypass", icon: "fas fa-forward" }
        ]
      }).catch(() => "cancel");

      if (choice !== "bypass") {
        return ui.notifications.warn("Action blocked: assign the required crew role or enable module automation.");
      }
    }

    const actionType = normalizeActionType(action);
    const specialist = usesCrewBonus(action, actionType, "attack") && ACTION_TYPES[actionType]?.attack || usesCrewBonus(action, actionType, "formula")
      ? await getSpecialist(crew, requiredRole)
      : { member: null, parts: [], modifier: 0 };

    // Roll first: an invalid formula must not consume Energy.
    let rolled;
    try {
      rolled = await rollAction(action, actionType, specialist, this._advantagestate);
    } catch (error) {
      return ui.notifications.warn(error.message);
    }

    if (remainingEnergy !== null) {
      await this.actor.update({ [`flags.${MODULE_ID}.ship.energy`]: { value: remainingEnergy } });
    }

    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: renderActionCard({ action, actionType, cost, linkedModule, specialist, ...rolled }),
      rolls: rolled.sections.map(section => section.roll),
      flags: { [MODULE_ID]: { group, actionId: id } }
    };
    ChatMessage.applyRollMode?.(messageData, game.settings.get("core", "rollMode"));
    await ChatMessage.create(messageData);
  }

  async _openLinkedActor(entries, id) {
    const entry = byId(entries, id);
    if (!entry?.actorUuid) return;

    const actor = await fromUuid(entry.actorUuid);
    if (!actor) return ui.notifications.warn("The linked Actor could not be found.");
    actor.sheet.render(true);
  }

  async _promptPrisoner(existing = null) {
    const actors = game.actors
      .filter(actor => ["character", "npc"].includes(actor.type))
      .sort((a, b) => a.name.localeCompare(b.name));

    const form = await promptForm({
      title: existing ? "Edit Prisoner" : "Add Prisoner",
      label: existing ? "Save Prisoner" : "Add Prisoner",
      content: [
        selectField("Linked Actor", "actorUuid", [["", "Custom prisoner record"], ...actors.map(actor => [actor.uuid, actor.name])], existing?.actorUuid ?? ""),
        inputField("Name", "name", (existing?.actorUuid ? fromUuidSync(existing.actorUuid, { strict: false })?.name : null) ?? existing?.name),
        textareaField("Notes (optional)", "notes", existing?.notes, 'rows="3" placeholder="Charges, ransom, interrogation notes..."')
      ].join("")
    });
    if (!form) return null;

    const prisoner = {
      actorUuid: form.actorUuid || "",
      name: (form.name ?? "").trim(),
      notes: (form.notes ?? "").trim(),
      img: ""
    };
    if (prisoner.actorUuid) {
      const actor = await fromUuid(prisoner.actorUuid);
      if (actor) Object.assign(prisoner, { name: prisoner.name || actor.name, img: actor.img, actorUuid: actor.uuid });
    }
    if (!prisoner.name) {
      ui.notifications.warn("Enter a prisoner name or select an actor.");
      return null;
    }
    return prisoner;
  }

  /** Adds a prisoner, or edits the one with `id`. */
  async _editPrisoner(id = null) {
    const existing = id ? byId(this._ship().prisoners, id) : null;
    if (id && !existing) return;

    const prisoner = await this._promptPrisoner(existing);
    if (!prisoner) return;

    await this._updateShip(ship => {
      const list = (ship.prisoners ??= []);
      const target = id ? byId(list, id) : null;
      if (id && !target) return;
      if (prisoner.actorUuid && list.some(entry => entry.id !== id && entry.actorUuid === prisoner.actorUuid)) {
        ui.notifications.info(`${prisoner.name} is already held on this ship.`);
        return;
      }
      if (target) Object.assign(target, prisoner);
      else list.push({ id: foundry.utils.randomID(), ...prisoner });
    });
  }

  async _removePrisoner(id) {
    if (!await confirmRemoval("Prisoner", byId(this._ship().prisoners, id)?.name)) return;
    await this._updateShip(ship => { ship.prisoners = (ship.prisoners ?? []).filter(prisoner => prisoner.id !== id); });
  }

  /** Prompts for module (or facility) settings; returns null when cancelled or unnamed. */
  async _promptModule(existing = null, kind = "module") {
    kind = existing?.kind ?? (kind in MODULE_KINDS ? kind : "module");
    const { label } = MODULE_KINDS[kind];
    const shipAc = Number(this._ship().armorClass ?? 10) || 0;
    const yesNo = [["true", "Yes"], ["false", "No"]];
    const form = await promptForm({
      title: existing ? `Edit ${label}` : `Create ${label}`,
      label: existing ? `Save ${label}` : `Create ${label}`,
      content: [
        inputField(`${label} Name`, "name", existing?.name, { attrs: `placeholder="${kind === "facility" ? "Medbay" : "Engines"}"` }),
        checkField("Targetable", "targetable", existing ? isTargetable(existing) : true, `Targetable ${label.toLowerCase()}s have a health pool and Armor Class shown on the sheet. Untargetable ones have neither.`),
        inputField("Maximum Health", "maxHp", existing && isTargetable(existing) ? existing.maxHp ?? 10 : 10, { type: "number", attrs: 'min="0"' }),
        inputField("Armor Class", "armorClass", existing ? (existing.armorClass ?? shipAc) : "", { type: "number", attrs: `step="1" placeholder="Ship AC (${shipAc})"`, hint: "Leave blank, or keep the ship's value, to follow the ship's AC." }),
        inputField("Power Draw", "powerDraw", getModuleDraw(existing ?? {}), { type: "number", attrs: 'min="0" step="1"', hint: "Energy consumed each turn while the module is switched on and intact." }),
        inputField("Power Output", "powerOutput", getModuleOutput(existing ?? {}), { type: "number", attrs: 'min="0" step="1"', hint: "Energy generated each turn (generators, reactors) while switched on and intact." }),
        selectField("Automated", "automated", yesNo.toReversed(), String(existing?.automated === true)),
        inputField("Maximum Charges", "maxCharges", getModuleMaxCharges(existing ?? {}), { type: "number", attrs: 'min="0" step="1"', hint: `Optional resource counter, such as ammunition. Adjusted by hand from the ${label.toLowerCase()}'s card; 0 means none.` }),
        inputField("Charge Type", "chargeLabel", existing ? existing.chargeLabel || "Charges" : "", { attrs: 'placeholder="Charges"', hint: "What the counter is called, such as Ammunition. Leave blank for Charges." }),
        textareaField("Description (optional)", "description", existing?.description, `rows="3" placeholder="A short blurb shown on the ${label.toLowerCase()}"`)
      ].join("")
    });

    const name = (form?.name ?? "").trim();
    if (!name) return null;
    const targetable = form.targetable === "on";
    const armorClass = String(form.armorClass ?? "").trim();
    const parsedAc = armorClass !== "" && Number.isFinite(Number(armorClass)) ? Math.floor(Number(armorClass)) : null;
    // The prefilled ship value only becomes the module's own AC when it already had one.
    const ownAc = parsedAc === shipAc && existing?.armorClass == null ? null : parsedAc;
    return {
      name,
      kind,
      targetable,
      maxHp: targetable ? Math.max(0, Number(form.maxHp) || 0) : 0,
      armorClass: targetable ? ownAc : null,
      powerDraw: Math.max(0, Math.floor(Number(form.powerDraw)) || 0),
      powerOutput: Math.max(0, Math.floor(Number(form.powerOutput)) || 0),
      automated: form.automated === "true",
      maxCharges: Math.max(0, Math.floor(Number(form.maxCharges)) || 0),
      chargeLabel: (form.chargeLabel ?? "").trim(),
      description: (form.description ?? "").trim()
    };
  }

  async _addModule(existing = null, kind = "module") {
    const data = await this._promptModule(existing, kind);
    if (!data) return;

    await this._updateShip(ship => {
      ship.modules ??= [];
      if (!existing) {
        ship.modules.push({ id: foundry.utils.randomID(), ...data, hp: data.maxHp, charges: data.maxCharges });
        return;
      }
      const module = byId(ship.modules, existing.id);
      if (!module) return;
      // A module that was not targetable starts at full health when made targetable.
      const hadHealth = isTargetable(module) && (Number(module.maxHp) || 0) > 0;
      const hp = hadHealth ? Math.min(Number(module.hp) || 0, data.maxHp) : data.maxHp;
      // Charges likewise start full when first added, and are capped when the maximum is lowered.
      const charges = getModuleMaxCharges(module) > 0 ? Math.min(Number(module.charges) || 0, data.maxCharges) : data.maxCharges;
      Object.assign(module, data, { hp, charges });
      delete module.destructible;
    });
  }

  async _editModule(id) {
    const module = byId(this._ship().modules, id);
    if (module) await this._addModule(module);
  }

  /** Manual charge adjustment: `delta` is a number of charges, or "max" to refill. */
  async _adjustCharges(id, delta) {
    await this._updateShip(ship => {
      const module = byId(ship.modules, id);
      const max = getModuleMaxCharges(module ?? {});
      if (!max) return;
      const current = Math.max(0, Math.min(max, Number(module.charges) || 0));
      module.charges = delta === "max" ? max : Math.max(0, Math.min(max, current + (Math.floor(Number(delta)) || 0)));
    });
  }

  /** Damage or repair (`repair`) a module's health. */
  async _adjustModule(id, repair) {
    const amount = await promptAmount("Module", repair);
    if (!amount) return;

    await this._updateShip(ship => {
      const module = byId(ship.modules, id);
      if (!module || !isTargetable(module)) return;
      const hp = Number(module.hp) || 0;
      module.hp = repair ? Math.min(Number(module.maxHp) || 0, hp + amount) : Math.max(0, hp - amount);
    });
  }

  _showPage(page) {
    if (!SHEET_PAGES.includes(page)) return;
    this._activePage = page;
    const root = this.element;
    for (const tab of root.querySelectorAll(".sheet-tab")) {
      const active = tab.dataset.page === page;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    }
    for (const section of root.querySelectorAll(".sheet-page")) {
      section.classList.toggle("active", section.dataset.page === page);
    }
    const body = root.querySelector(".sheet-body");
    if (body) body.scrollTop = 0;
  }

  /** Repairs a pool; damage to hull is absorbed by temporary HP first, barrier damage only reduces the pool. */
  async _adjustPool(pool, repair) {
    const config = POOLS[pool];
    if (!config) return;
    const amount = await promptAmount(config.label, repair);
    if (!amount) return;

    const path = `flags.${MODULE_ID}.ship.${config.source}`;
    const data = this._ship()[config.source] ?? {};
    const value = Number(data.value) || 0;
    if (repair) {
      return this.actor.update({ [`${path}.value`]: Math.min(Math.max(0, Number(data.max) || 0), value + amount) });
    }
    const temp = Math.max(0, Number(data.temp) || 0);
    const absorbed = Math.min(temp, amount);
    const update = { [`${path}.value`]: Math.max(0, value - (amount - absorbed)) };
    if (absorbed) update[`${path}.temp`] = temp - absorbed;
    return this.actor.update(update);
  }

  /** Switches a module on or off; the stored Energy is capped to the new net maximum. */
  async _toggleModulePower(id) {
    await this._updateShip(async ship => {
      const module = byId(ship.modules, id);
      if (!module) return;
      module.enabled = module.enabled === false;
      if (ship.energy?.value == null) return;
      const { max } = await getShipEnergy(ship);
      ship.energy.value = Math.min(Number(ship.energy.value) || 0, max);
    });
  }

  async _removeModule(id) {
    const module = byId(this._ship().modules, id);
    if (!await confirmRemoval(MODULE_KINDS[module?.kind]?.label ?? "Module", module?.name)) return;
    await this._updateShip(ship => {
      ship.modules = (ship.modules ?? []).filter(module => module.id !== id);
      for (const group of Object.keys(ACTION_GROUPS)) {
        for (const action of (ship[group] ?? [])) {
          if (action.moduleId === id) action.moduleId = null;
        }
      }
    });
  }

  async _createLinkedModule(moduleId) {
    const data = await this._promptModule();
    if (!data) return false;

    await this._updateShip(ship => {
      ship.modules ??= [];
      ship.modules.push({ id: moduleId, ...data, hp: data.maxHp, charges: data.maxCharges });
    });
    return true;
  }
}

Hooks.once("init", () => {
  CONFIG.CARNIUS_EXPLORATION_SHIPS = {
    crewRoles: {
      crew: { label: "Crew", actionGroup: null, icon: "fa-users" },
      captain: { label: "Captain", actionGroup: "captainActions", icon: "fa-anchor" },
      captainAux: { label: "Captain's Auxiliary", actionGroup: null, icon: "fa-anchor" },
      shipwright: { label: "Shipwright", actionGroup: "shipActions", icon: "fa-gears" },
      shipwrightAux: { label: "Shipwright's Auxiliary", actionGroup: null, icon: "fa-gears" },
      artillerist: { label: "Artillerist", actionGroup: "weapons", icon: "fa-crosshairs" },
      artilleristAux: { label: "Artillerist's Auxiliary", actionGroup: null, icon: "fa-crosshairs" }
    }
  };

  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    foundry.documents.Actor,
    "carnius-exploration-ships",
    CarniusShipSheet,
    {
      types: ["vehicle"],
      label: "Carnius Special Vehicle",
      makeDefault: false
    }
  );

  foundry.applications.handlebars.loadTemplates([
    "modules/carnius-exploration-ships/templates/ship-sheet.hbs"
  ]);
});

/** Each specialist role has one holder: demotes anyone else (other than `exceptId`) holding `role`. */
function claimRole(crew, role, exceptId) {
  if (role === "crew") return;
  for (const other of crew) {
    if (other.id !== exceptId && other.role === role) other.role = "crew";
  }
}

/** The weapon a Somatic crew member acts on, or "" for the whole ship; the Artillerist always has a weapon when one exists. */
function resolveSomaticTarget(member, weapons = []) {
  if (member.role === "captain" || member.role === "shipwright") return "";
  if (weapons.some(action => action.id === member.somaticTarget)) return member.somaticTarget;
  return member.role === "artillerist" ? (weapons[0]?.id ?? "") : "";
}

/** Specialists are always Somatic, Auxiliaries always Energy; only generic crew choose. */
function getCrewMode(member) {
  if (isAuxiliary(member)) return "energy";
  const specialist = CREW_ROLE_KEYS.includes(member.role) && member.role !== "crew";
  return specialist || member.mode === "somatic" ? "somatic" : "energy";
}

function getCrewEnergyContribution(rating) {
  const value = Number(rating) || 0;
  if (value < 1) return 0;
  return Math.floor((value - 1) / 5) + 1;
}

/** Level (characters) or CR (NPCs) of a linked crew actor; falls back to the stored rating. */
function getActorRating(actor, fallback = 0) {
  if (actor?.type === "npc") return Number(actor.system?.details?.cr) || 0;
  if (actor?.type === "character") {
    const levels = Object.values(actor.system?.classes ?? {}).reduce((total, entry) => total + (Number(entry.levels) || 0), 0);
    return levels || Number(actor.system?.details?.level ?? actor.system?.attributes?.level ?? 0) || 0;
  }
  return Number(fallback) || 0;
}

/** Energy drawn per turn by a module (0 when unset). */
function getModuleDraw(module) {
  return Math.max(0, Math.floor(Number(module.powerDraw)) || 0);
}

/** A module only drains power while switched on, intact and drawing more than 0. */
function getPowerDrain(modules = []) {
  return modules.reduce((total, module) => {
    if (module.enabled === false || isModuleDestroyed(module)) return total;
    return total + getModuleDraw(module);
  }, 0);
}

/** Energy generated per turn by a module (0 when unset). */
function getModuleOutput(module) {
  return Math.max(0, Math.floor(Number(module.powerOutput)) || 0);
}

/** A module only generates power while switched on and intact. */
function getPowerOutput(modules = []) {
  return modules.reduce((total, module) => {
    if (module.enabled === false || isModuleDestroyed(module)) return total;
    return total + getModuleOutput(module);
  }, 0);
}

/** Crew Energy (`gross`), passive module `drain`, module `generation`, and the resulting net `max`. */
async function getShipEnergy(ship = {}) {
  const gross = await getCrewEnergyMax(ship.crew);
  const drain = getPowerDrain(ship.modules);
  const generation = getPowerOutput(ship.modules);
  return { gross, drain, generation, max: Math.max(0, gross + generation - drain) };
}

/** Total Energy pool of the energy-mode crew; linked actors are resolved in parallel. */
async function getCrewEnergyMax(crew = []) {
  const contributions = await Promise.all(crew.filter(member => getCrewMode(member) === "energy" && !isAuxiliary(member)).map(async member => {
    const actor = member.actorUuid ? await fromUuid(member.actorUuid) : null;
    return getCrewEnergyContribution(getActorRating(actor, member.rating));
  }));
  return contributions.reduce((total, value) => total + value, 0);
}

/**
 * What a crew member adds to the d20 rolls of their role, as `{ value, label }` parts:
 * the specialist stat modifier (linked actors), plus Proficiency for the Captain or the
 * Energy they can provide for the Shipwright and Artillerist.
 */
function getRollBonuses(member, actor) {
  if (isAuxiliary(member)) return [];
  const ability = ABILITY_KEYS.includes(member.ability) ? member.ability : "wis";
  const parts = [];
  if (actor) parts.push({ value: Number(actor.system?.abilities?.[ability]?.mod) || 0, label: ability.toUpperCase() });
  if (member.role === "captain") {
    if (actor) parts.push({ value: Number(actor.system?.attributes?.prof) || 0, label: "Proficiency" });
  } else if (member.role === "shipwright" || member.role === "artillerist") {
    parts.push({ value: getCrewEnergyContribution(getActorRating(actor, member.rating)), label: "Energy" });
  }
  return parts;
}

const sumParts = parts => parts.reduce((total, part) => total + part.value, 0);

async function getSpecialist(crew, role) {
  const member = crew.find(entry => entry.role === role);
  const aux = crew.find(entry => entry.role === `${role}Aux`);
  let auxParts = [];
  if (aux) {
    const auxActor = aux.actorUuid ? await fromUuid(aux.actorUuid) : null;
    const value = Math.floor(getCrewEnergyContribution(getActorRating(auxActor, aux.rating)) / 2);
    if (value) auxParts = [{ value, label: "Auxiliary" }];
  }
  if (!member) return { member: null, parts: auxParts, modifier: sumParts(auxParts) };

  const actor = member.actorUuid ? await fromUuid(member.actorUuid) : null;
  const parts = [...getRollBonuses(member, actor), ...auxParts];
  return { member, parts, modifier: sumParts(parts) };
}

function formatSignedBonus(value) {
  const number = Number(value) || 0;
  return number >= 0 ? `+${number}` : `${number}`;
}

/**
 * Whether an action adds its role holder's modifiers to the attack roll (`"attack"`) or to its
 * formula (`"formula"`). Stored per action; unset defaults to on for attack rolls and ability checks.
 */
function usesCrewBonus(action, actionType, field) {
  const stored = field === "attack" ? action.crewAttack : action.crewFormula;
  if (typeof stored === "boolean") return stored;
  return field === "attack" || actionType === "check";
}

const describeParts = parts => parts.filter(part => part.value).map(part => `${part.label} ${formatSignedBonus(part.value)}`).join(", ");
const appendBonus = (formula, total) => total ? `${formula} ${total < 0 ? "-" : "+"} ${Math.abs(total)}` : formula;

function normalizeActionType(action) {
  if (action.actionType === "weapon") return "attack";
  return action.actionType || (action.damage ? "attack" : "utility");
}

/**
 * Only the values that are set and relevant to the action's type, each shown once.
 * Attacks combine formula and damage type into one entry; other types show them separately.
 */
function getActionFacts(action, actionType, crewParts = []) {
  const type = ACTION_TYPES[actionType] ?? ACTION_TYPES.utility;
  const formula = String(action.formula || action.damage || "").trim();
  const effect = String(action.effectType || action.damageType || "").trim();
  const facts = [];
  const add = (icon, text, title) => { if (text) facts.push({ icon, text, title }); };

  add("fa-bolt", `${Math.max(0, Number(action.cost) || 0)} Energy`, "Energy cost");
  const crewFormulaParts = usesCrewBonus(action, actionType, "formula") ? crewParts : [];
  if (type.attack) {
    // Shown values match the rolls: the action's own bonus plus what the role holder adds, where enabled.
    const attackParts = usesCrewBonus(action, actionType, "attack") ? crewParts : [];
    const breakdown = [`Attack Bonus ${formatSignedBonus(action.attackBonus)}`, describeParts(attackParts)].filter(Boolean);
    add("fa-dice-d20", `${formatSignedBonus((Number(action.attackBonus) || 0) + sumParts(attackParts))} to hit`, breakdown.join(", "));
    add(type.formula[2], [formula && appendBonus(formula, sumParts(crewFormulaParts)), effect].filter(Boolean).join(" "), describeParts(crewFormulaParts) ? `Damage (${describeParts(crewFormulaParts)})` : "Damage");
    add("fa-ruler", String(action.range ?? "").trim(), "Range");
  } else {
    const base = formula || (actionType === "check" ? "1d20" : "");
    add(type.formula[2], base && appendBonus(base, sumParts(crewFormulaParts)), describeParts(crewFormulaParts) ? `${type.formula[0]} (${describeParts(crewFormulaParts)})` : type.formula[0]);
    if (type.effect) add(type.effect[2], effect, type.effect[0]);
  }
  add("fa-bullseye", String(action.target ?? "").trim(), "Target");
  return facts;
}

const MODULE_HEALTH_STATES = {
  healthy: { healthLabel: "Nominal", healthIcon: "fa-circle-check" },
  damaged: { healthLabel: "Damaged", healthIcon: "fa-triangle-exclamation" },
  degraded: { healthLabel: "Degraded", healthIcon: "fa-triangle-exclamation" },
  critical: { healthLabel: "Critical", healthIcon: "fa-circle-exclamation" },
  destroyed: { healthLabel: "Inoperative", healthIcon: "fa-skull" },
  indestructible: { healthLabel: "Untargetable", healthIcon: "fa-shield-halved" }
};

/** Shared by pools and modules: no health left is destroyed, 20% or less critical, 50% or less is degraded, below max damaged. */
function healthState(current, max, noneState) {
  if (max <= 0) return noneState;
  if (current <= 0) return "destroyed";
  if ((current / max) * 100 <= 50) return "degraded";
  if ((current / max) * 100 <= 20) return "critical";
  return current < max ? "damaged" : "healthy";
}

/** Hull / barrier card data, using the same state vocabulary as modules. */
function preparePool(kind, ship) {
  const { label, icon, ariaLabel, damageTitle, repairTitle, source, fields, states, compact = false } = POOLS[kind];
  const data = ship[source] ?? {};
  const max = Math.max(0, Number(data.max) || 0);
  const value = Math.max(0, Number(data.value) || 0);
  const state = healthState(value, max, "none");

  return {
    key: kind, label, icon, ariaLabel, damageTitle, repairTitle, compact,
    value, max, state,
    percent: max > 0 ? Math.min(100, (value / max) * 100) : 0,
    stateLabel: states[state],
    stateIcon: state === "none" ? "fa-minus" : MODULE_HEALTH_STATES[state].healthIcon,
    fields: fields.map(([fieldLabel, key]) => ({ label: fieldLabel, field: `${source}.${key}`, value: data[key] }))
  };
}

/**
 * Targetable modules have a health pool and Armor Class. Entries saved before this setting existed
 * keep their old `destructible` value (destructible unless stated otherwise).
 */
function isTargetable(module) {
  return module.targetable ?? module.destructible !== false;
}

/** A targetable module with a health pool and no health left is destroyed. */
function isModuleDestroyed(module) {
  return isTargetable(module) && (Number(module.maxHp) || 0) > 0 && (Number(module.hp) || 0) <= 0;
}

/** Charges a module can hold (0 when it has none). */
function getModuleMaxCharges(module) {
  return Math.max(0, Math.floor(Number(module.maxCharges)) || 0);
}

/** `shipAc` is the default for modules with no AC of their own. */
function prepareModule(module, shipAc) {
  const ownAc = module.armorClass === null || module.armorClass === "" || module.armorClass === undefined ? NaN : Number(module.armorClass);
  const hasOwnAc = Number.isFinite(ownAc);
  const targetable = isTargetable(module);
  const max = targetable ? Math.max(0, Number(module.maxHp) || 0) : 0;
  const hp = Math.max(0, Math.min(max, Number(module.hp) || 0));
  const state = healthState(hp, max, "indestructible");
  const offline = module.enabled === false;
  const destroyed = state === "destroyed";
  const draw = getModuleDraw(module);
  const output = getModuleOutput(module);
  const maxCharges = getModuleMaxCharges(module);
  const charges = Math.max(0, Math.min(maxCharges, Number(module.charges) || 0));

  // Draw and output share one on/off switch widget.
  const powerChip = (kind, amount, icon, text, activeTitle, destroyedTitle) => amount && {
    kind,
    state: offline ? "power-off" : destroyed ? "power-inactive" : "power-on",
    pressed: !offline,
    icon: offline ? "fa-power-off" : icon,
    text: `${text} \u00b7 ${offline ? "Off" : "On"}`,
    title: offline ? "Switched off: click to switch on" : `${destroyed ? destroyedTitle : activeTitle}. Click to switch off`
  };

  return {
    ...module,
    kind: module.kind === "facility" ? "facility" : "module",
    targetable,
    armorClass: hasOwnAc ? ownAc : (Number(shipAc) || 0),
    acTitle: hasOwnAc ? "Armor Class" : "Armor Class (uses the ship's AC)",
    automated: module.automated === true,
    description: String(module.description ?? "").trim(),
    maxCharges,
    chargeLabel: String(module.chargeLabel ?? "").trim() || "Charges",
    charges,
    // One pip per charge while that stays readable; larger pools show the count only.
    chargePips: maxCharges > 0 && maxCharges <= 20 ? Array.from({ length: maxCharges }, (_, index) => index < charges) : [],
    powerDraw: draw,
    powerOutput: output,
    powerChips: [
      powerChip("power-draw", draw, "fa-bolt", `${draw} Power`, `Drawing ${draw} Energy per turn`, "Destroyed: draws no power"),
      powerChip("power-output", output, "fa-plug-circle-bolt", `+${output} Output`, `Generating ${output} Energy per turn`, "Destroyed: generates no power")
    ].filter(Boolean),
    enabled: !offline,
    offline,
    draining: !offline && !destroyed && draw > 0,
    hp,
    maxHp: max,
    destroyed,
    healthPercent: max > 0 ? (hp / max) * 100 : 100,
    healthState: state,
    ...MODULE_HEALTH_STATES[state]
  };
}

const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const byId = (list, id) => (list ?? []).find(entry => entry.id === id);

// Dialog form fields: a labelled input, textarea or select, with an optional hint.
const formGroup = (label, control, hint = "") => `<div class="form-group"><label>${label}</label>${control}${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
const inputField = (label, name, value, { type = "text", attrs = "", hint = "" } = {}) =>
  formGroup(label, `<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}>`, hint);
const textareaField = (label, name, value, attrs = "") => formGroup(label, `<textarea name="${name}" ${attrs}>${esc(value)}</textarea>`);
const selectField = (label, name, options, current) => formGroup(label, `<select name="${name}">${
  options.map(([value, text]) => `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(text)}</option>`).join("")
}</select>`);
const checkField = (label, name, checked, hint = "") => formGroup(label, `<input name="${name}" type="checkbox" ${checked ? "checked" : ""}>`, hint);

/** Asks before deleting an entry; resolves true only when confirmed. */
async function confirmRemoval(kind, name) {
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: `Remove ${kind}` },
    content: `<p>Remove <strong>${esc(name || kind)}</strong>? This cannot be undone.</p>`,
    rejectClose: false
  });
  return confirmed === true;
}

/** DialogV2 form prompt: resolves with the submitted fields, or null if dismissed. */
function promptForm({ title, content, label, icon = "fas fa-check" }) {
  return foundry.applications.api.DialogV2.prompt({
    classes: ["carnius-dialog"],
    window: { title, resizable: true },
    content,
    ok: { label, icon, callback: (event, button) => Object.fromEntries(new FormData(button.form)) },
    rejectClose: false
  });
}

/** Asks for a damage or repair amount to apply to `subject` ("Hull", "Module", ...). */
async function promptAmount(subject, repair) {
  const verb = repair ? "Repair" : "Damage";
  const form = await promptForm({
    title: `${verb} ${subject}`,
    label: `Apply ${verb}`,
    content: formGroup(`${verb} Amount`, '<input name="amount" type="number" min="1" value="1" autofocus>')
  });
  return form ? Math.max(1, Math.floor(Number(form.amount)) || 1) : null;
}

/* ------------------------------------------------------------------ */
/*  Rolling and chat output                                           */
/* ------------------------------------------------------------------ */

/** Evaluates a formula, or returns null when it is not a rollable dice expression (e.g. "30 ft"). */
async function tryRoll(formula) {
  try {
    const roll = new foundry.dice.Roll(formula);
    if (roll.terms.some(term => term instanceof foundry.dice.terms.StringTerm)) return null;
    return await roll.evaluate();
  } catch (error) {
    return null;
  }
}

/** Builds `1d20 + 2[Attack Bonus] + 3[WIS]`, skipping zero modifiers. */
function buildD20Formula(modifiers, base = "1d20", advantageState = 1) {
  switch (advantageState) {
    case 2: base = base.replace(/1d20/i, "2d20kh1"); break; // Advantage
    case 1: break; // Normal
    case 0: base = base.replace(/1d20/i, "2d20kl1"); break; // Disadvantage
  }
  return modifiers.reduce((formula, { value, label }) => {
    const amount = Number(value) || 0;
    if (!amount) return formula;
    return `${formula} ${amount < 0 ? "-" : "+"} ${Math.abs(amount)}${label ? `[${label}]` : ""}`;
  }, base);
}

/** Resolves every roll an action needs. Throws a user-facing Error before anything is spent. */
async function rollAction(action, actionType, specialist, advantageState = 1) {
  const sections = [];
  let effectText = "";
  const typeLabel = ACTION_TYPE_LABELS[actionType] ?? "Result";
  const effectType = action.effectType || action.damageType || "";
  const crewFormulaParts = usesCrewBonus(action, actionType, "formula") ? specialist.parts : [];

  if (actionType === "attack") {
    const attackFormula = buildD20Formula([
      { value: action.attackBonus, label: "Attack Bonus" },
      ...(usesCrewBonus(action, actionType, "attack") ? specialist.parts : [])
    ], "1d20", advantageState);
    sections.push({ kind: "attack", label: "Attack Roll", roll: await new foundry.dice.Roll(attackFormula).evaluate() });

    const damageFormula = (action.formula || action.damage || "").trim();
    if (damageFormula) {
      const damageRoll = await tryRoll(buildD20Formula(crewFormulaParts, damageFormula, advantageState));
      if (!damageRoll) throw new Error(`${action.name}: the damage formula "${damageFormula}" is not a valid roll. Edit the action to fix it.`);
      sections.push({ kind: "damage", label: effectType ? `Damage \u2014 ${effectType}` : "Damage", roll: damageRoll });
    }
  } else if (actionType === "check") {
    const modifiers = crewFormulaParts;
    const custom = (action.formula || "").trim();
    let roll = custom ? await tryRoll(buildD20Formula(modifiers, custom, advantageState)) : null;
    roll ??= await new foundry.dice.Roll(buildD20Formula(modifiers, "1d20", advantageState)).evaluate();
    sections.push({ kind: "check", label: effectType ? `${effectType} Check` : "Ability Check", roll });
  } else if (action.formula) {
    const roll = await tryRoll(buildD20Formula(crewFormulaParts, action.formula, advantageState));
    if (roll) sections.push({ kind: "result", label: effectType ? `${typeLabel} \u2014 ${effectType}` : typeLabel, roll });
    else effectText = [action.formula, effectType].filter(Boolean).join(" \u2014 ");
  }

  return { sections, effectText };
}

/** The kept d20 result of a roll, or null when it has no d20. */
function getNaturalD20(roll) {
  const die = roll.dice.find(term => term.faces === 20);
  return die?.results.find(result => result.active)?.result ?? null;
}

/** Every term of a roll with its raw dice faces visible, e.g. `[14] + 2 Attack Bonus + 3 WIS`. */
function renderTerms(roll) {
  const { DiceTerm, OperatorTerm, NumericTerm } = foundry.dice.terms;

  return roll.terms.map(term => {
    if (term instanceof DiceTerm) {
      const faces = term.results.map(result => {
        const classes = ["carnius-die"];
        if (!result.active) classes.push("discarded");
        if (result.result === term.faces) classes.push("max");
        else if (result.result === 1) classes.push("min");
        return `<span class="${classes.join(" ")}">${result.result}</span>`;
      }).join("");
      return `<span class="carnius-term"><span class="carnius-term-label">${esc(term.expression)}</span><span class="carnius-faces">${faces}</span></span>`;
    }
    if (term instanceof OperatorTerm) return `<span class="carnius-op">${esc(term.operator)}</span>`;
    if (term instanceof NumericTerm) {
      return `<span class="carnius-term"><span class="carnius-flat">${term.number}</span>${term.flavor ? `<span class="carnius-term-label">${esc(term.flavor)}</span>` : ""}</span>`;
    }
    return `<span class="carnius-term"><span class="carnius-flat">${esc(term.total ?? term.expression)}</span></span>`;
  }).join("");
}

/** One roll in the style of a core dice roll: formula, raw dice breakdown, then the total. */
function renderRollBlock({ roll, label, kind }) {
  const natural = kind === "damage" || kind === "result" ? null : getNaturalD20(roll);
  const state = natural === 20 ? "critical" : natural === 1 ? "fumble" : "";
  const badge = state
    ? `<span class="carnius-badge ${state}"><i class="fas ${state === "critical" ? "fa-star" : "fa-skull"}" aria-hidden="true"></i> Natural ${natural}</span>`
    : "";

  return `<section class="dice-roll carnius-roll ${kind} ${state}">
    <div class="carnius-roll-header"><span class="carnius-roll-label">${esc(label)}</span>${badge}</div>
    <div class="dice-result">
      <div class="dice-formula">${esc(roll.formula)}</div>
      <div class="carnius-breakdown">${renderTerms(roll)}</div>
      <h4 class="dice-total ${state}">${roll.total}</h4>
    </div>
  </section>`;
}

function renderActionCard({ action, actionType, cost, linkedModule, specialist, sections, effectText }) {
  const tag = (icon, text) => `<span class="carnius-tag"><i class="fas ${icon}" aria-hidden="true"></i> ${esc(text)}</span>`;

  const tags = [
    tag("fa-tag", ACTION_TYPE_LABELS[actionType] ?? actionType),
    cost > 0 ? tag("fa-bolt", `${cost} Energy`) : "",
    linkedModule ? tag(linkedModule.automated ? "fa-robot" : "fa-microchip", `${linkedModule.name}${linkedModule.automated ? " (Automated)" : ""}`) : "",
    specialist.member ? tag("fa-user", [specialist.member.name, ...specialist.parts.filter(part => part.value).map(part => `${part.label} ${formatSignedBonus(part.value)}`)].join(" \u00b7 ")) : ""
  ].join("");

  const details = [["Target", action.target], ["Range", action.range]]
    .filter(([, value]) => value)
    .map(([name, value]) => `<li><strong>${name}:</strong> ${esc(value)}</li>`)
    .join("");

  return `<div class="carnius-roll-card">
    <header class="carnius-card-header">
      <h3 class="carnius-card-title">${esc(action.name)}</h3>
      <div class="carnius-card-tags">${tags}</div>
    </header>
    ${details ? `<ul class="carnius-card-details">${details}</ul>` : ""}
    ${sections.map(renderRollBlock).join("")}
    ${effectText ? `<p class="carnius-effect"><strong>Effect:</strong> ${esc(effectText)}</p>` : ""}
    ${action.description ? `<p class="carnius-description">${esc(action.description)}</p>` : ""}
  </div>`;
}
