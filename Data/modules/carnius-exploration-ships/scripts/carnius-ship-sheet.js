const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const MODULE_ID = "carnius-exploration-ships";
const CREW_ROLE_KEYS = ["crew", "captain", "shipwright", "artillerist"];
const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const ROLE_BY_GROUP = { captainActions: "captain", shipActions: "shipwright", weapons: "artillerist" };
const ACTION_GROUPS = {
  captainActions: { title: "Captain Actions", icon: "fa-anchor" },
  shipActions: { title: "Ship Actions", icon: "fa-gears" },
  weapons: { title: "Weapons", icon: "fa-crosshairs" }
};
const SHEET_PAGES = ["overview", "crew", ...Object.keys(ACTION_GROUPS), "modules"];
const POOLS = {
  hull: {
    label: "Hull",
    states: { healthy: "Intact", damaged: "Damaged", critical: "Critical", destroyed: "Destroyed", none: "Not set" }
  },
  shields: {
    label: "Shields",
    states: { healthy: "Fully charged", damaged: "Reduced", critical: "Low", destroyed: "Down", none: "No shields" }
  }
};
const ACTION_TYPE_LABELS = {
  attack: "Attack", heal: "Healing", movement: "Movement", repair: "Repair",
  defense: "Defense", check: "Ability Check", buff: "Buff", debuff: "Debuff",
  resource: "Resource", utility: "Utility"
};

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
      changePortrait() { return this._changePortrait(); },
      addCrew() { return this._addCrew(); },
      removeCrew(event, target) { return this._removeCrew(target.dataset.crewId); },
      editCrew(event, target) { return this._editCrew(target.dataset.crewId); },
      openCrew(event, target) { return this._openCrew(target.dataset.crewId); },
      setCrewMode(event, target) { return this._toggleCrewMode(target.dataset.crewId); },
      resetEnergy() { return this._resetEnergy(); },
      addAction(event, target) { return this._addAction(target.dataset.group); },
      removeAction(event, target) { return this._removeAction(target.dataset.group, target.dataset.actionId); },
      editAction(event, target) { return this._editAction(target.dataset.group, target.dataset.actionId); },
      useAction(event, target) { return this._useAction(target.dataset.group, target.dataset.actionId); },
      addModule() { return this._addModule(); },
      editModule(event, target) { return this._editModule(target.dataset.moduleId); },
      damageModule(event, target) { return this._damageModule(target.dataset.moduleId); },
      repairModule(event, target) { return this._repairModule(target.dataset.moduleId); },
      removeModule(event, target) { return this._removeModule(target.dataset.moduleId); },
      togglePower(event, target) { return this._toggleModulePower(target.dataset.moduleId); },
      damagePool(event, target) { return this._damagePool(target.dataset.pool); },
      repairPool(event, target) { return this._repairPool(target.dataset.pool); },
      showPage(event, target) { return this._showPage(target.dataset.page); }
    }
  };

  /** Page currently shown; kept across re-renders. */
  _activePage = "overview";

  static PARTS = {
    sheet: {
      template: "modules/carnius-exploration-ships/templates/ship-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const stored = this.actor.getFlag(MODULE_ID, "ship") ?? {};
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
      captainActions: [],
      shipActions: [],
      weapons: []
    }, stored, { inplace: false }));
    context.ship = ship;
    context.actorName = this.actor.name;
    context.portrait = this.actor.img || "icons/svg/mystery-man.svg";
    context.activePage = this._activePage;
    context.hull = preparePool("hull", ship.hp?.value, ship.hp?.max, ship.hp?.temp);
    context.shields = preparePool("shields", ship.shields?.value, ship.shields?.max);

    // One pass over the crew: role holders, role counts and energy totals.
    const crewCounts = { crew: 0, captain: 0, shipwright: 0, artillerist: 0 };
    const roleHolders = {};
    let energyGross = 0;
    let somaticCrewCount = 0;
    for (const member of ship.crew) {
      crewCounts[member.role] += 1;
      roleHolders[member.role] ??= member;
      if (member.mode === "energy") energyGross += getCrewEnergyContribution(member.rating);
      else if (member.mode === "somatic") somaticCrewCount += 1;
    }

    const modulesById = new Map();
    ship.modules = (ship.modules ?? []).map(module => {
      const prepared = prepareModule(module);
      modulesById.set(prepared.id, prepared);
      return prepared;
    });

    // Net maximum = crew Energy + generation - drain, counting only enabled, intact modules.
    const energyDrain = getPowerDrain(ship.modules);
    const energyGeneration = getPowerOutput(ship.modules);
    const energyMax = Math.max(0, energyGross + energyGeneration - energyDrain);

    const roles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;
    context.actionGroups = {};
    context.roleSummary = [];
    for (const [key, definition] of Object.entries(ACTION_GROUPS)) {
      const role = ROLE_BY_GROUP[key];
      const holder = roleHolders[role] ?? null;
      const crewed = holder !== null;

      ship[key] = (ship[key] ?? []).map(action => {
        const module = action.moduleId ? modulesById.get(action.moduleId) : null;
        const status = module?.destroyed || module?.offline ? "disabled" : module?.automated ? "automated" : crewed ? "ready" : "uncrewed";
        const actionType = normalizeActionType(action);
        return {
          ...action,
          typeLabel: ACTION_TYPE_LABELS[actionType] ?? ACTION_TYPE_LABELS.utility,
          facts: getActionFacts(action, actionType),
          description: String(action.description ?? "").trim(),
          moduleName: action.moduleId ? (module?.name || "Unknown Module") : "",
          moduleDestroyed: module?.destroyed ?? false,
          moduleOffline: module?.offline ?? false,
          status
        };
      });

      context.actionGroups[key] = { key, ...definition, role, roleLabel: roles[role].label, roleAssigned: crewed, roleHolderName: holder?.name ?? "" };
      context.roleSummary.push({ label: roles[role].label, icon: definition.icon, count: crewCounts[role], assigned: crewed });
    }

    const storedEnergy = ship.energy?.value;
    const energyValue = storedEnergy == null ? energyMax : Math.max(0, Math.min(Number(storedEnergy) || 0, energyMax));
    ship.energy = { value: energyValue };

    context.energyMax = energyMax;
    context.energyGross = energyGross;
    context.energyDrain = energyDrain;
    context.energyGeneration = energyGeneration;
    context.energyCrewCount = energyGross;
    context.somaticCrewCount = somaticCrewCount;
    context.energyState = energyMax <= 0 ? (energyGross + energyGeneration > 0 ? "empty" : "none") : energyValue <= 0 ? "empty" : energyValue < energyMax ? "partial" : "full";
    context.crewRoles = roles;
    context.crewCounts = crewCounts;

    return context;
  }

  async _prepareCrewLinks(ship) {
    const crew = await Promise.all((ship.crew ?? []).map(async member => {
      const normalizedMember = {
        ...member,
        rating: Number(member.rating) || 0,
        role: CREW_ROLE_KEYS.includes(member.role) ? member.role : "crew",
        ability: member.ability || "wis",
      };
      if (!normalizedMember.actorUuid) return { ...normalizedMember, linked: false, energyContribution: getCrewEnergyContribution(normalizedMember.rating) };
      const actor = await fromUuid(normalizedMember.actorUuid);
      if (!actor) return { ...normalizedMember, linked: true, missing: true, energyContribution: getCrewEnergyContribution(normalizedMember.rating) };

      const rating = getActorRating(actor, normalizedMember.rating);

      return {
        ...normalizedMember,
        name: actor.name,
        img: actor.img,
        rating,
        energyContribution: getCrewEnergyContribution(rating),
        linked: true,
        missing: false,
        actorType: actor.type
      };
    }));
    return { ...ship, crew };
  }

  _canDragDrop(selector) {
    return this.isEditable;
  }

  async _onDrop(event) {
    event.preventDefault();

    const crewSection = event.target.closest(".crew-section");
    if (!crewSection) return;

    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
    } catch (error) {
      return;
    }

    if (data.type !== "Actor") return ui.notifications.warn("Only Actors can be assigned as crew.");

    const actor = await fromUuid(data.uuid);
    if (!actor) return;
    if (!["character", "npc"].includes(actor.type)) {
      return ui.notifications.warn("Only player characters and NPCs can be assigned as crew.");
    }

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

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const root = this.element;

    // Delegated listeners are bound once on the persistent window element;
    // part re-renders only replace the inner DOM, so nothing is rebound per render.
    root.addEventListener("change", event => this._onSheetChange(event));
    root.addEventListener("dragenter", event => {
      const section = event.target.closest?.(".crew-section");
      if (!section) return;
      event.preventDefault();
      section.classList.add("drag-over");
    });
    root.addEventListener("dragover", event => {
      if (!event.target.closest?.(".crew-section")) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    root.addEventListener("dragleave", event => {
      const section = event.target.closest?.(".crew-section");
      if (section && !section.contains(event.relatedTarget)) section.classList.remove("drag-over");
    });
    root.addEventListener("drop", event => {
      const section = event.target.closest?.(".crew-section");
      if (!section) return;
      section.classList.remove("drag-over");
      this._onDrop(event);
    });
  }

  _onRender(context, options) {
    super._onRender(context, options);
    if (this.isEditable) return;
    const controls = this.element.querySelectorAll(".carnius-ship-sheet :is(input, select, textarea, button:not(.linked-name, .sheet-tab))");
    for (const control of controls) control.disabled = true;
  }

  async _onSheetChange(event) {
    const input = event.target;
    if (!(input instanceof HTMLElement) || !this.isEditable) return;
    const data = input.dataset;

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

  _changePortrait() {
    if (!this.isEditable) return;
    return new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: this.actor.img,
      callback: path => this.actor.update({ img: path })
    }).render({ force: true });
  }

  async _updateShip(mutator) {
    const ship = foundry.utils.deepClone(this.actor.getFlag(MODULE_ID, "ship") ?? {});
    await mutator(ship);
    await this.actor.setFlag(MODULE_ID, "ship", ship);
  }

  /** Add Crew and Edit Crew share one dialog; `existing` pre-fills it. Resolves with the new fields, or null. */
  async _promptCrew(existing = null) {
    const esc = foundry.utils.escapeHTML;
    const sel = (current, value) => current === value ? "selected" : "";
    const actors = game.actors
      .filter(actor => ["character", "npc"].includes(actor.type))
      .sort((a, b) => a.name.localeCompare(b.name));
    const roles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;
    const role = CREW_ROLE_KEYS.includes(existing?.role) ? existing.role : "crew";
    const ability = ABILITY_KEYS.includes(existing?.ability) ? existing.ability : "wis";
    const mode = existing?.mode === "somatic" ? "somatic" : "energy";

    const form = await promptForm({
      title: existing ? "Edit Crew" : "Add Crew",
      label: existing ? "Save Crew" : "Add Crew",
      content: `
        <div class="form-group"><label>Linked Actor</label><select name="actorUuid">
          <option value="">Custom crew record</option>
          ${actors.map(actor => `<option value="${esc(actor.uuid)}" ${sel(existing?.actorUuid, actor.uuid)}>${esc(actor.name)}</option>`).join("")}
        </select></div>
        <div class="form-group"><label>Name</label><input name="name" type="text" value="${esc(existing?.name ?? "")}"></div>
        <div class="form-group"><label>Role</label><select name="role">${CREW_ROLE_KEYS.map(key => `<option value="${key}" ${sel(role, key)}>${esc(roles[key].label)}</option>`).join("")}</select></div>
        <div class="form-group"><label>Specialist Stat</label><select name="ability">${ABILITY_KEYS.map(key => `<option value="${key}" ${sel(ability, key)}>${key.toUpperCase()}</option>`).join("")}</select></div>
        <div class="form-group"><label>Mode</label><select name="mode"><option value="energy" ${sel(mode, "energy")}>Energy</option><option value="somatic" ${sel(mode, "somatic")}>Somatic</option></select></div>
        <div class="form-group"><label>CR / Level</label><input name="rating" type="number" min="0" step="0.25" value="${esc(existing?.rating ?? 1)}"></div>
        <div class="form-group"><label>Somatic Function</label><textarea name="somaticFunction" rows="3" placeholder="What does this crew member do in Somatic mode?">${esc(existing?.somaticFunction ?? "")}</textarea></div>`
    });
    if (!form) return null;

    const member = {
      actorUuid: form.actorUuid || "",
      name: (form.name ?? "").trim(),
      role: CREW_ROLE_KEYS.includes(form.role) ? form.role : "crew",
      ability: ABILITY_KEYS.includes(form.ability) ? form.ability : "wis",
      mode: form.mode === "somatic" ? "somatic" : "energy",
      rating: Math.max(0, Number(form.rating) || 0),
      somaticFunction: (form.somaticFunction ?? "").trim(),
      img: ""
    };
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

  async _addCrew() {
    const member = await this._promptCrew();
    if (!member) return;

    await this._updateShip(ship => {
      ship.crew ??= [];
      if (member.actorUuid && ship.crew.some(entry => entry.actorUuid === member.actorUuid)) {
        ui.notifications.info(`${member.name} is already assigned to this ship.`);
        return;
      }
      claimRole(ship.crew, member.role, null);
      ship.crew.push({ id: foundry.utils.randomID(), ...member });
    });
  }

  async _editCrew(id) {
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const existing = (ship.crew ?? []).find(entry => entry.id === id);
    if (!existing) return;

    const member = await this._promptCrew(existing);
    if (!member) return;

    await this._updateShip(current => {
      const target = (current.crew ?? []).find(entry => entry.id === id);
      if (!target) return;
      if (member.actorUuid && current.crew.some(entry => entry.id !== id && entry.actorUuid === member.actorUuid)) {
        ui.notifications.info(`${member.name} is already assigned to this ship.`);
        return;
      }
      claimRole(current.crew, member.role, id);
      // Keep the stored portrait for custom records; linked actors supply their own.
      Object.assign(target, member, { img: member.img || (member.actorUuid ? "" : target.img ?? "") });
    });
  }

  async _removeCrew(id) {
    await this._updateShip(ship => { ship.crew = (ship.crew ?? []).filter(member => member.id !== id); });
  }

  async _toggleCrewMode(id) {
    if (!id) return;
    await this._updateShip(ship => {
      const member = (ship.crew ?? []).find(entry => entry.id === id);
      if (member) member.mode = member.mode === "energy" ? "somatic" : "energy";
    });
  }

  async _resetEnergy() {
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const { max } = await getShipEnergy(ship);
    await this.actor.update({ [`flags.${MODULE_ID}.ship.energy`]: { value: max } });
  }

  async _addAction(group) {
    const typeResult = await promptForm({
      title: "Choose Action Type",
      label: "Configure",
      content: `<div class="form-group"><label>Action Type</label><select name="actionType">${
        Object.entries(ACTION_TYPE_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")
      }</select></div>`
    }).then(form => form?.actionType);

    if (!typeResult || !(typeResult in ACTION_TYPE_LABELS)) return;
    const result = await this._configureTypedAction(typeResult);
    if (!result?.name) return;

    await this._updateShip(ship => {
      ship[group] ??= [];
      ship[group].push({
        id: foundry.utils.randomID(),
        actionType: typeResult,
        ...result
      });
    });
  }

  async _configureTypedAction(actionType, existing = null) {
    const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const moduleOptions = [
      `<option value="">No Module</option>`,
      ...(ship.modules ?? []).map(module => `<option value="${esc(module.id)}" ${existing?.moduleId === module.id ? "selected" : ""}>${esc(module.name)}</option>`),
      `<option value="__create__">Create Custom Module...</option>`
    ].join("");

    // [field name, label, input type, default for new actions, placeholder]
    const typeFields = {
      attack: [["attackBonus", "Attack Bonus", "number", 0], ["formula", "Damage Formula", "text", "1d10"], ["effectType", "Damage Type", "text", "Force"], ["range", "Range", "text", "", "120 ft"]],
      heal: [["formula", "Healing Formula", "text", "1d8"]],
      movement: [["formula", "Distance / Movement", "text", "30 ft"], ["effectType", "Movement Type", "text", "Normal"]],
      repair: [["formula", "Repair Formula", "text", "1d6"]],
      defense: [["formula", "Defense Bonus", "text", "+2 AC"], ["effectType", "Duration", "text", "Until next turn"]],
      check: [["formula", "Check Formula", "text", "1d20"], ["effectType", "Ability / Skill", "text", ""]],
      buff: [["formula", "Effect Formula", "text", ""], ["effectType", "Duration", "text", "Until next turn"]],
      debuff: [["formula", "Effect Formula", "text", ""], ["effectType", "Duration", "text", "Until next turn"]],
      resource: [["formula", "Resource Formula", "text", "1"], ["effectType", "Resource / Target", "text", ""]],
      utility: [["formula", "Effect / Roll Formula", "text", ""], ["effectType", "Effect Type", "text", ""]]
    };
    const targetDefaults = { heal: "One ship system or ally", repair: "Ship hull or system" };

    // Editing keeps stored values (including legacy `damage` / `damageType`); new actions get defaults.
    const initial = (name, fallback) => {
      if (!existing) return fallback;
      if (name === "formula") return existing.formula || existing.damage || "";
      if (name === "effectType") return existing.effectType || existing.damageType || "";
      return existing[name] ?? "";
    };
    const extraFields = (typeFields[actionType] ?? []).map(([name, label, type, fallback, placeholder]) =>
      `<div class="form-group"><label>${label}</label><input name="${name}" type="${type}" value="${esc(initial(name, fallback))}"${placeholder ? ` placeholder="${placeholder}"` : ""}></div>`
    ).join("");

    const form = await promptForm({
      title: `Configure ${ACTION_TYPE_LABELS[actionType] ?? "Action"} Action`,
      label: existing ? "Save Action" : "Add Action",
      content: `
        <div class="form-group"><label>Name</label><input name="name" type="text" value="${esc(existing?.name)}"></div>
        <div class="form-group"><label>Energy Cost</label><input name="cost" type="number" min="0" value="${esc(existing?.cost ?? 1)}"></div>
        ${extraFields}
        <div class="form-group"><label>Target</label><input name="target" type="text" value="${esc(existing ? existing.target : (targetDefaults[actionType] ?? ""))}"></div>
        <div class="form-group"><label>Description (optional)</label><textarea name="description" rows="3" placeholder="A short blurb shown on the action card">${esc(existing?.description)}</textarea></div>
        <div class="form-group"><label>Required Module</label><select name="moduleId">${moduleOptions}</select></div>`
    });
    if (!form) return null;

    const text = name => (form[name] ?? "").trim();
    const result = {
      name: text("name"),
      cost: Math.max(0, Number(form.cost) || 0),
      formula: text("formula"),
      attackBonus: Number(form.attackBonus) || 0,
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
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return ui.notifications.warn("This action could not be found.");

    const crew = ship.crew ?? [];
    const linkedModule = action.moduleId ? (ship.modules ?? []).find(module => module.id === action.moduleId) : null;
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
    const needsSpecialist = actionType === "attack" || actionType === "check";
    const specialist = needsSpecialist ? await getSpecialistModifier(crew, requiredRole) : { modifier: 0, member: null, label: "" };

    // Roll first: an invalid formula must not consume Energy.
    let rolled;
    try {
      rolled = await rollAction(action, actionType, specialist);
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

  async _openCrew(id) {
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const member = (ship.crew ?? []).find(entry => entry.id === id);
    if (!member?.actorUuid) return;

    const actor = await fromUuid(member.actorUuid);
    if (!actor) return ui.notifications.warn("The linked crew Actor could not be found.");
    actor.sheet.render(true);
  }

  async _editAction(group, id) {
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return;

    const actionType = normalizeActionType(action);
    const result = await this._configureTypedAction(actionType, action);
    if (!result?.name) return;

    await this._updateShip(currentShip => {
      const index = (currentShip[group] ?? []).findIndex(entry => entry.id === id);
      if (index >= 0) currentShip[group][index] = { id, actionType, ...result };
    });
  }

  /** Prompts for module settings; returns null when cancelled or unnamed. */
  async _promptModule(existing = null) {
    const esc = foundry.utils.escapeHTML;
    const destructible = existing?.destructible !== false;
    const form = await promptForm({
      title: existing ? "Edit Module" : "Create Module",
      label: existing ? "Save Module" : "Create Module",
      content: `
        <div class="form-group"><label>Module Name</label><input name="name" type="text" value="${esc(existing?.name || "")}" placeholder="Engines"></div>
        <div class="form-group"><label>Destructible Module</label><select name="destructible"><option value="true" ${destructible ? "selected" : ""}>Yes</option><option value="false" ${destructible ? "" : "selected"}>No</option></select></div>
        <div class="form-group"><label>Maximum Health</label><input name="maxHp" type="number" min="0" value="${esc(existing?.maxHp ?? 10)}"></div>
        <div class="form-group"><label>Power Draw</label><input name="powerDraw" type="number" min="0" step="1" value="${esc(getModuleDraw(existing ?? {}))}"><p class="hint">Energy consumed each turn while the module is switched on and intact.</p></div>
        <div class="form-group"><label>Power Output</label><input name="powerOutput" type="number" min="0" step="1" value="${esc(getModuleOutput(existing ?? {}))}"><p class="hint">Energy generated each turn (generators, reactors) while switched on and intact.</p></div>
        <div class="form-group"><label>Automated</label><select name="automated"><option value="false" ${existing?.automated === true ? "" : "selected"}>No</option><option value="true" ${existing?.automated === true ? "selected" : ""}>Yes</option></select></div>`
    });

    const name = (form?.name ?? "").trim();
    if (!name) return null;
    const isDestructible = form.destructible === "true";
    return {
      name,
      destructible: isDestructible,
      maxHp: isDestructible ? Math.max(0, Number(form.maxHp) || 0) : 0,
      powerDraw: Math.max(0, Math.floor(Number(form.powerDraw)) || 0),
      powerOutput: Math.max(0, Math.floor(Number(form.powerOutput)) || 0),
      automated: form.automated === "true"
    };
  }

  async _addModule(existing = null) {
    const data = await this._promptModule(existing);
    if (!data) return;

    await this._updateShip(ship => {
      ship.modules ??= [];
      if (!existing) {
        ship.modules.push({ id: foundry.utils.randomID(), ...data, hp: data.maxHp });
        return;
      }
      const module = ship.modules.find(entry => entry.id === existing.id);
      if (!module) return;
      // A module that was previously indestructible starts at full health when made destructible.
      const wasDestructible = (Number(module.maxHp) || 0) > 0;
      const hp = wasDestructible ? Math.min(Number(module.hp) || 0, data.maxHp) : data.maxHp;
      Object.assign(module, data, { hp });
    });
  }

  async _editModule(id) {
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const module = (ship.modules ?? []).find(entry => entry.id === id);
    if (module) await this._addModule(module);
  }

  async _damageModule(id) {
    const amount = await promptAmount("Damage Module", "Damage Amount", "Apply Damage");
    if (!amount) return;

    await this._updateShip(ship => {
      const module = (ship.modules ?? []).find(entry => entry.id === id);
      if (module?.destructible) module.hp = Math.max(0, (Number(module.hp) || 0) - amount);
    });
  }

  async _repairModule(id) {
    const amount = await promptAmount("Repair Module", "Repair Amount", "Apply Repair");
    if (!amount) return;

    await this._updateShip(ship => {
      const module = (ship.modules ?? []).find(entry => entry.id === id);
      if (module?.destructible) module.hp = Math.min(Number(module.maxHp) || 0, (Number(module.hp) || 0) + amount);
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

  /** Hull damage is absorbed by temporary HP first; shield damage only reduces the shield pool. */
  async _damagePool(pool) {
    if (!POOLS[pool]) return;
    const amount = await promptAmount(`Damage ${POOLS[pool].label}`, "Damage Amount", "Apply Damage");
    if (!amount) return;
    const path = `flags.${MODULE_ID}.ship`;
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};

    if (pool === "shields") {
      const value = Math.max(0, (Number(ship.shields?.value) || 0) - amount);
      return this.actor.update({ [`${path}.shields.value`]: value });
    }
    const temp = Math.max(0, Number(ship.hp?.temp) || 0);
    const absorbed = Math.min(temp, amount);
    const value = Math.max(0, (Number(ship.hp?.value) || 0) - (amount - absorbed));
    return this.actor.update({ [`${path}.hp.temp`]: temp - absorbed, [`${path}.hp.value`]: value });
  }

  async _repairPool(pool) {
    if (!POOLS[pool]) return;
    const amount = await promptAmount(`Repair ${POOLS[pool].label}`, "Repair Amount", "Apply Repair");
    if (!amount) return;
    const ship = this.actor.getFlag(MODULE_ID, "ship") ?? {};
    const field = pool === "shields" ? "shields" : "hp";
    const max = Math.max(0, Number(ship[field]?.max) || 0);
    const value = Math.min(max, (Number(ship[field]?.value) || 0) + amount);
    return this.actor.update({ [`flags.${MODULE_ID}.ship.${field}.value`]: value });
  }

  /** Switches a module on or off; the stored Energy is capped to the new net maximum. */
  async _toggleModulePower(id) {
    await this._updateShip(async ship => {
      const module = (ship.modules ?? []).find(entry => entry.id === id);
      if (!module) return;
      module.enabled = module.enabled === false;
      if (ship.energy?.value == null) return;
      const { max } = await getShipEnergy(ship);
      ship.energy.value = Math.min(Number(ship.energy.value) || 0, max);
    });
  }

  async _removeModule(id) {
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
      ship.modules.push({ id: moduleId, ...data, hp: data.maxHp });
    });
    return true;
  }
}

Hooks.once("init", () => {
  CONFIG.CARNIUS_EXPLORATION_SHIPS = {
    crewRoles: {
      crew: { label: "Crew", actionGroup: null, icon: "fa-users" },
      captain: { label: "Captain", actionGroup: "captainActions", icon: "fa-anchor" },
      shipwright: { label: "Shipwright", actionGroup: "shipActions", icon: "fa-gears" },
      artillerist: { label: "Artillerist", actionGroup: "weapons", icon: "fa-crosshairs" }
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
  const contributions = await Promise.all(crew.filter(member => member.mode === "energy").map(async member => {
    const actor = member.actorUuid ? await fromUuid(member.actorUuid) : null;
    return getCrewEnergyContribution(getActorRating(actor, member.rating));
  }));
  return contributions.reduce((total, value) => total + value, 0);
}

async function getSpecialistModifier(crew, role) {
  const member = crew.find(entry => entry.role === role);
  if (!member) return { modifier: 0, member: null, label: "" };

  const ability = ABILITY_KEYS.includes(member.ability) ? member.ability : "wis";
  let modifier = 0;
  if (member.actorUuid) {
    const actor = await fromUuid(member.actorUuid);
    modifier = Number(actor?.system?.abilities?.[ability]?.mod) || 0;
  }
  return { modifier, member, label: member.actorUuid ? ability.toUpperCase() : "" };
}

function formatSignedBonus(value) {
  const number = Number(value) || 0;
  return number >= 0 ? `+${number}` : `${number}`;
}

function normalizeActionType(action) {
  if (action.actionType === "weapon") return "attack";
  return action.actionType || (action.damage ? "attack" : "utility");
}

/** Icons for each type's formula and effect fields, plus the label shown for the effect field. */
const ACTION_FACT_ICONS = {
  attack: { formula: ["fa-burst", "Damage"], effect: null },
  heal: { formula: ["fa-heart-pulse", "Healing"], effect: null },
  repair: { formula: ["fa-screwdriver-wrench", "Repair"], effect: null },
  movement: { formula: ["fa-route", "Distance"], effect: ["fa-compass", "Movement type"] },
  defense: { formula: ["fa-shield-halved", "Defense bonus"], effect: ["fa-hourglass-half", "Duration"] },
  check: { formula: ["fa-dice-d20", "Check"], effect: ["fa-list-check", "Ability / Skill"] },
  buff: { formula: ["fa-wand-sparkles", "Effect"], effect: ["fa-hourglass-half", "Duration"] },
  debuff: { formula: ["fa-wand-sparkles", "Effect"], effect: ["fa-hourglass-half", "Duration"] },
  resource: { formula: ["fa-coins", "Resource"], effect: ["fa-box", "Resource / Target"] },
  utility: { formula: ["fa-calculator", "Effect / Roll"], effect: ["fa-tag", "Effect type"] }
};

/**
 * Only the values that are set and relevant to the action's type, each shown once.
 * Attacks combine formula and damage type into one entry; other types show them separately.
 */
function getActionFacts(action, actionType) {
  const formula = String(action.formula || action.damage || "").trim();
  const effect = String(action.effectType || action.damageType || "").trim();
  const icons = ACTION_FACT_ICONS[actionType] ?? ACTION_FACT_ICONS.utility;
  const facts = [];
  const add = (icon, text, title) => { if (text) facts.push({ icon, text, title }); };

  add("fa-bolt", `${Math.max(0, Number(action.cost) || 0)} Energy`, "Energy cost");
  if (actionType === "attack") {
    add("fa-dice-d20", `${formatSignedBonus(action.attackBonus)} to hit`, "Attack bonus");
    add(icons.formula[0], [formula, effect].filter(Boolean).join(" "), "Damage");
    add("fa-ruler", String(action.range ?? "").trim(), "Range");
  } else {
    add(icons.formula[0], formula, icons.formula[1]);
    if (icons.effect) add(icons.effect[0], effect, icons.effect[1]);
  }
  add("fa-bullseye", String(action.target ?? "").trim(), "Target");
  return facts;
}

const MODULE_HEALTH_STATES = {
  healthy: { healthLabel: "Operational", healthIcon: "fa-circle-check" },
  damaged: { healthLabel: "Damaged", healthIcon: "fa-triangle-exclamation" },
  critical: { healthLabel: "Critical", healthIcon: "fa-circle-exclamation" },
  destroyed: { healthLabel: "Destroyed", healthIcon: "fa-skull" },
  indestructible: { healthLabel: "Indestructible", healthIcon: "fa-shield-halved" }
};

/** Hull / shield pool display data, using the same state vocabulary as modules. */
function preparePool(kind, value, max, temp = 0) {
  const maximum = Math.max(0, Number(max) || 0);
  const current = Math.max(0, Number(value) || 0);
  const percent = maximum > 0 ? Math.min(100, (current / maximum) * 100) : 0;

  let state = "healthy";
  if (maximum <= 0) state = "none";
  else if (current <= 0) state = "destroyed";
  else if (percent <= 25) state = "critical";
  else if (current < maximum) state = "damaged";

  return {
    value: current,
    max: maximum,
    temp: Math.max(0, Number(temp) || 0),
    percent,
    state,
    label: POOLS[kind].states[state],
    icon: state === "none" ? "fa-minus" : MODULE_HEALTH_STATES[state].healthIcon
  };
}

/** A module with a health pool and no health left is destroyed. */
function isModuleDestroyed(module) {
  return (Number(module.maxHp) || 0) > 0 && (Number(module.hp) || 0) <= 0;
}

function prepareModule(module) {
  const max = Math.max(0, Number(module.maxHp) || 0);
  const hp = Math.max(0, Math.min(max, Number(module.hp) || 0));
  const percent = max > 0 ? (hp / max) * 100 : 100;

  let state = "healthy";
  if (max <= 0) state = "indestructible";
  else if (hp <= 0) state = "destroyed";
  else if (percent <= 25) state = "critical";
  else if (hp < max) state = "damaged";

  return {
    ...module,
    automated: module.automated === true,
    powerDraw: getModuleDraw(module),
    powerOutput: getModuleOutput(module),
    enabled: module.enabled !== false,
    offline: module.enabled === false,
    draining: module.enabled !== false && state !== "destroyed" && getModuleDraw(module) > 0,
    hp,
    maxHp: max,
    destroyed: state === "destroyed",
    healthPercent: percent,
    healthState: state,
    ...MODULE_HEALTH_STATES[state]
  };
}

/** DialogV2 form prompt: resolves with the submitted fields, or null if dismissed. */
function promptForm({ title, content, label, icon = "fas fa-check" }) {
  return foundry.applications.api.DialogV2.prompt({
    window: { title },
    content,
    ok: { label, icon, callback: (event, button) => Object.fromEntries(new FormData(button.form)) },
    rejectClose: false
  });
}

async function promptAmount(title, fieldLabel, buttonLabel) {
  const form = await promptForm({
    title,
    label: buttonLabel,
    content: `<div class="form-group"><label>${fieldLabel}</label><input name="amount" type="number" min="1" value="1" autofocus></div>`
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
function buildD20Formula(modifiers, base = "1d20") {
  return modifiers.reduce((formula, { value, label }) => {
    const amount = Number(value) || 0;
    if (!amount) return formula;
    return `${formula} ${amount < 0 ? "-" : "+"} ${Math.abs(amount)}${label ? `[${label}]` : ""}`;
  }, base);
}

/** Resolves every roll an action needs. Throws a user-facing Error before anything is spent. */
async function rollAction(action, actionType, specialist) {
  const sections = [];
  let effectText = "";
  const typeLabel = ACTION_TYPE_LABELS[actionType] ?? "Result";
  const effectType = action.effectType || action.damageType || "";

  if (actionType === "attack") {
    const attackFormula = buildD20Formula([
      { value: action.attackBonus, label: "Attack Bonus" },
      { value: specialist.modifier, label: specialist.label }
    ]);
    sections.push({ kind: "attack", label: "Attack Roll", roll: await new foundry.dice.Roll(attackFormula).evaluate() });

    const damageFormula = (action.formula || action.damage || "").trim();
    if (damageFormula) {
      const damageRoll = await tryRoll(damageFormula);
      if (!damageRoll) throw new Error(`${action.name}: the damage formula "${damageFormula}" is not a valid roll. Edit the action to fix it.`);
      sections.push({ kind: "damage", label: effectType ? `Damage \u2014 ${effectType}` : "Damage", roll: damageRoll });
    }
  } else if (actionType === "check") {
    const modifiers = [{ value: specialist.modifier, label: specialist.label }];
    const custom = (action.formula || "").trim();
    let roll = custom ? await tryRoll(buildD20Formula(modifiers, custom)) : null;
    roll ??= await new foundry.dice.Roll(buildD20Formula(modifiers)).evaluate();
    sections.push({ kind: "check", label: effectType ? `${effectType} Check` : "Ability Check", roll });
  } else if (action.formula) {
    const roll = await tryRoll(action.formula);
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
  const esc = foundry.utils.escapeHTML;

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
  const esc = foundry.utils.escapeHTML;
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
  const esc = foundry.utils.escapeHTML;
  const tag = (icon, text) => `<span class="carnius-tag"><i class="fas ${icon}" aria-hidden="true"></i> ${esc(text)}</span>`;

  const tags = [
    tag("fa-tag", ACTION_TYPE_LABELS[actionType] ?? actionType),
    cost > 0 ? tag("fa-bolt", `${cost} Energy`) : "",
    linkedModule ? tag(linkedModule.automated ? "fa-robot" : "fa-microchip", `${linkedModule.name}${linkedModule.automated ? " (Automated)" : ""}`) : "",
    specialist.member ? tag("fa-user", `${specialist.member.name}${specialist.label ? ` \u00b7 ${specialist.label} ${formatSignedBonus(specialist.modifier)}` : ""}`) : ""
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
