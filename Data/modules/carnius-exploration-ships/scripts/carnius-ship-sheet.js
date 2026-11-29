const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

class CarniusShipSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["carnius-exploration-ships", "dnd5e", "sheet", "actor", "vehicle"],
    position: { width: 760, height: 780 },
    window: { resizable: true },
    form: {
      submitOnChange: false,
      closeOnSubmit: false
    }
  };

  static PARTS = {
    sheet: {
      template: "modules/carnius-exploration-ships/templates/ship-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const ship = this.actor.getFlag("carnius-exploration-ships", "ship") ?? {};
    const rawShip = foundry.utils.mergeObject({
      armorClass: 10,
      hp: { value: 0, max: 0, temp: 0 },
      speed: 0,
      shields: { value: 0, max: 0 },
      resistances: "",
      energy: { value: null },
      modules: [],
      crew: [],
      captainActions: [],
      shipActions: [],
      weapons: []
    }, ship, { inplace: false });

    context.ship = await this._prepareCrewLinks(rawShip);
    context.ship.modules = (context.ship.modules ?? []).map(module => {
      const max = Math.max(0, Number(module.maxHp) || 0);
      const value = Math.max(0, Math.min(max, Number(module.hp) || 0));
      return { ...module, automated: module.automated === true, hp: value, maxHp: max, destroyed: max > 0 && value <= 0, healthPercent: max > 0 ? (value / max) * 100 : 100 };
    });

    for (const group of ["captainActions", "shipActions", "weapons"] ) {
      context.ship[group] = (context.ship[group] ?? []).map(action => {
        if (!action.moduleId) return action;
        const module = context.ship.modules.find(entry => entry.id === action.moduleId);
        return { ...action, moduleName: module?.name || "Unknown Module", moduleDestroyed: module?.destroyed ?? false };
      });
    }

    context.actionGroups = {
      captainActions: { key: "captainActions", title: "Captain Actions", icon: "fa-anchor", role: "captain", roleLabel: "Captain", roleAssigned: context.ship.crew.some(member => member.role === "captain") },
      shipActions: { key: "shipActions", title: "Ship Actions", icon: "fa-gears", role: "shipwright", roleLabel: "Shipwright", roleAssigned: context.ship.crew.some(member => member.role === "shipwright") },
      weapons: { key: "weapons", title: "Weapons", icon: "fa-crosshairs", role: "artillerist", roleLabel: "Artillerist", roleAssigned: context.ship.crew.some(member => member.role === "artillerist") }
    };

    context.energyCrewCount = context.ship.crew
      .filter(crew => crew.mode === "energy")
      .reduce((total, crew) => total + getCrewEnergyContribution(crew.rating), 0);
    context.somaticCrewCount = context.ship.crew.filter(crew => crew.mode === "somatic").length;
    context.energyMax = context.energyCrewCount;
    const storedEnergy = context.ship.energy?.value;
    const energyValue = storedEnergy == null ? context.energyMax : Math.max(0, Math.min(Number(storedEnergy), context.energyMax));
    context.ship.energy = { value: energyValue };

    context.crewRoles = CONFIG.CARNIUS_EXPLORATION_SHIPS.crewRoles;
    context.crewCounts = Object.fromEntries(Object.keys(context.crewRoles).map(role => {
      return [role, context.ship.crew.filter(member => member.role === role).length];
    }));

    return context;
  }

  async _prepareCrewLinks(ship) {
    const crew = await Promise.all((ship.crew ?? []).map(async member => {
      const normalizedMember = {
        ...member,
        rating: Number(member.rating) || 0,
        role: ["crew", "captain", "shipwright", "artillerist"].includes(member.role) ? member.role : "crew",
        ability: member.ability || "wis",
      };
      if (!normalizedMember.actorUuid) return { ...normalizedMember, linked: false };
      const actor = await fromUuid(normalizedMember.actorUuid);
      if (!actor) return { ...normalizedMember, linked: true, missing: true };

      let rating = Number(normalizedMember.rating) || 0;
      if (actor.type === "npc") rating = Number(actor.system?.details?.cr ?? 0);
      if (actor.type === "character") {
        const classes = actor.system?.classes ?? {};
        rating = Object.values(classes).reduce((total, entry) => total + (Number(entry.levels) || 0), 0);
        if (!rating) rating = Number(actor.system?.details?.level ?? actor.system?.attributes?.level ?? 0);
      }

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
    event.preventEvent?.();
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

  _onRender(context, options) {
    super._onRender(context, options);

    this.element.querySelectorAll(".crew-section").forEach(section => {
      section.addEventListener("dragenter", event => {
        event.preventDefault();
        section.classList.add("drag-over");
      });
      section.addEventListener("dragover", event => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      });
      section.addEventListener("dragleave", event => {
        if (!section.contains(event.relatedTarget)) section.classList.remove("drag-over");
      });
      section.addEventListener("drop", event => {
        section.classList.remove("drag-over");
        this._onDrop(event);
      });
    });

    this.element.querySelectorAll("[data-field]").forEach(input => {
      input.addEventListener("change", this._onStatChange.bind(this));
    });

    this.element.querySelectorAll("[data-actor-name]").forEach(input => {
      input.addEventListener("change", event => {
        const name = event.currentTarget.value.trim();
        if (name) this.actor.update({ name });
      });
    });

    this.element.querySelectorAll("[data-action]").forEach(button => {
      if (!button.classList.contains("action-use")) {
        button.addEventListener("click", this._onSheetAction.bind(this));
      }
    });

    this.element.querySelectorAll(".action-use").forEach(button => {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        this._useAction(button.dataset.group, button.dataset.actionId);
      });
    });

    this.element.querySelectorAll("[data-crew-role]").forEach(input => {
      input.addEventListener("change", event => {
        this._setCrewRole(event.currentTarget.dataset.crewRole, event.currentTarget.value);
      });
    });

    this.element.querySelectorAll("[data-crew-rating]").forEach(input => {
      input.addEventListener("change", event => {
        this._setCrewRating(event.currentTarget.dataset.crewRating, event.currentTarget.value);
      });
    });

    this.element.querySelectorAll("[data-crew-ability]").forEach(input => {
      input.addEventListener("change", event => {
        this._setCrewAbility(event.currentTarget.dataset.crewAbility, event.currentTarget.value);
      });
    });
  }

  async _onStatChange(event) {
    const input = event.currentTarget;
    const value = input.type === "number" ? Number(input.value) : input.value;
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-exploration-ships", "ship") ?? {});
    foundry.utils.setProperty(ship, input.dataset.field, value);
    await this.actor.setFlag("carnius-exploration-ships", "ship", ship);
  }

  async _onSheetAction(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const action = button.dataset.action;

    if (action === "addCrew") return this._addCrew();
    if (action === "removeCrew") return this._removeCrew(button.dataset.crewId);
    if (action === "openCrew") return this._openCrew(button.dataset.crewId);
    if (action === "setCrewMode") return this._toggleCrewMode(button.dataset.crewId);
    if (action === "resetEnergy") return this._resetEnergy();
    if (action === "addAction") return this._addAction(button.dataset.group);
    if (action === "removeAction") return this._removeAction(button.dataset.group, button.dataset.actionId);
    if (action === "editAction") return this._editAction(button.dataset.group, button.dataset.actionId);
    if (action === "addModule") return this._addModule();
    if (action === "editModule") return this._editModule(button.dataset.moduleId);
    if (action === "damageModule") return this._damageModule(button.dataset.moduleId);
    if (action === "repairModule") return this._repairModule(button.dataset.moduleId);
    if (action === "removeModule") return this._removeModule(button.dataset.moduleId);
  }

  async _updateShip(mutator) {
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-exploration-ships", "ship") ?? {});
    await mutator(ship);
    await this.actor.setFlag("carnius-exploration-ships", "ship", ship);
  }

  async _addCrew() {
    const content = `
      <form>
        <div class="form-group"><label>Linked Actor</label><select name="actorUuid">
          <option value="">Custom crew record</option>
          ${game.actors.map(actor => `<option value="${actor.uuid}">${foundry.utils.escapeHTML(actor.name)}</option>`).join("")}
        </select></div>
        <div class="form-group"><label>Name</label><input name="name" type="text"></div>
        <div class="form-group"><label>Role</label><select name="role"><option value="crew">Crew</option><option value="captain">Captain</option><option value="shipwright">Shipwright</option><option value="artillerist">Artillerist</option></select></div>
        <div class="form-group"><label>Mode</label><select name="mode"><option value="energy">Energy</option><option value="somatic">Somatic</option></select></div>
        <div class="form-group"><label>CR / Level</label><input name="rating" type="number" min="0" step="0.25" value="1"></div>
      </form>`;

    const result = await Dialog.prompt({
      title: "Add Crew",
      content,
      label: "Add Crew",
      callback: html => {
        const root = html[0];
        return {
          actorUuid: root.querySelector("[name='actorUuid']").value,
          name: root.querySelector("[name='name']").value.trim(),
          role: root.querySelector("[name='role']").value,
          rating: Math.max(0, Number(root.querySelector("[name='rating']")?.value) || 0),
          mode: root.querySelector("[name='mode']").value
        };
      }
    });

    if (!result) return;
    let member = result;
    if (result.actorUuid) {
      const actor = await fromUuid(result.actorUuid);
      if (actor) member = { ...member, name: result.name || actor.name, img: actor.img, actorUuid: actor.uuid };
    }
    if (!member.name) return ui.notifications.warn("Enter a crew name or select an actor.");

    await this._updateShip(ship => {
      ship.crew ??= [];
      if (member.role !== "crew") {
        for (const other of ship.crew) {
          if (other.role === member.role) other.role = "crew";
        }
      }
      ship.crew.push({ id: foundry.utils.randomID(), name: member.name, role: member.role, mode: member.mode, rating: member.rating ?? 0, img: member.img ?? "", actorUuid: member.actorUuid ?? "" });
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
    await this._updateShip(async ship => {
      let energyMax = 0;

      for (const member of (ship.crew ?? [])) {
        if (member.mode !== "energy") continue;

        let rating = Number(member.rating) || 0;
        if (member.actorUuid) {
          const actor = await fromUuid(member.actorUuid);
          if (actor?.type === "npc") {
            rating = Number(actor.system?.details?.cr ?? 0);
          } else if (actor?.type === "character") {
            const classes = actor.system?.classes ?? {};
            rating = Object.values(classes).reduce((total, entry) => total + (Number(entry.levels) || 0), 0);
            if (!rating) rating = Number(actor.system?.details?.level ?? actor.system?.attributes?.level ?? 0);
          }
        }

        energyMax += getCrewEnergyContribution(rating);
      }

      ship.energy = { value: energyMax };
    });
  }

  async _addAction(group) {
    const typeResult = await Dialog.prompt({
      title: "Choose Action Type",
      content: `<form>
        <div class="form-group"><label>Action Type</label><select name="actionType">
          <option value="attack">Attack</option>
          <option value="heal">Healing</option>
          <option value="movement">Movement</option>
          <option value="repair">Repair</option>
          <option value="defense">Defense</option>
          <option value="check">Ability Check</option>
          <option value="buff">Buff</option>
          <option value="debuff">Debuff</option>
          <option value="resource">Resource</option>
          <option value="utility">Utility</option>
        </select></div>
      </form>`,
      label: "Configure",
      callback: html => html[0].querySelector("[name='actionType']").value
    });

    if (!typeResult) return;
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
    const labels = {
      attack: "Attack", heal: "Healing", movement: "Movement", repair: "Repair",
      defense: "Defense", check: "Ability Check", buff: "Buff", debuff: "Debuff",
      resource: "Resource", utility: "Utility"
    };

    const ship = this.actor.getFlag("carnius-exploration-ships", "ship") ?? {};
    const moduleOptions = [`<option value="">No Module</option>`, ...(ship.modules ?? []).map(module => `<option value="${module.id}" ${existing?.moduleId === module.id ? "selected" : ""}>${foundry.utils.escapeHTML(module.name)}</option>`), `<option value="__create__">Create Custom Module...</option>`].join("");

    const extraFields = {
      attack: `<div class="form-group"><label>Attack Bonus</label><input name="attackBonus" type="number" value="${existing?.attackBonus ?? 0}"></div><div class="form-group"><label>Damage Formula</label><input name="formula" type="text" value="${existing?.formula || "1d10"}"></div><div class="form-group"><label>Damage Type</label><input name="effectType" type="text" value="${existing?.effectType || "Force"}"></div><div class="form-group"><label>Range</label><input name="range" type="text" value="${existing?.range || ""}" placeholder="120 ft"></div>`,
      heal: `<div class="form-group"><label>Healing Formula</label><input name="formula" type="text" value="1d8"></div><div class="form-group"><label>Target</label><input name="target" type="text" value="One ship system or ally"></div>`,
      movement: `<div class="form-group"><label>Distance / Movement</label><input name="formula" type="text" value="30 ft"></div><div class="form-group"><label>Movement Type</label><input name="effectType" type="text" value="Normal"></div>`,
      repair: `<div class="form-group"><label>Repair Formula</label><input name="formula" type="text" value="1d6"></div><div class="form-group"><label>Repair Target</label><input name="target" type="text" value="Ship hull or system"></div>`,
      defense: `<div class="form-group"><label>Defense Bonus</label><input name="formula" type="text" value="+2 AC"></div><div class="form-group"><label>Duration</label><input name="effectType" type="text" value="Until next turn"></div>`,
      check: `<div class="form-group"><label>Check Formula</label><input name="formula" type="text" value="1d20"></div><div class="form-group"><label>Ability / Skill</label><input name="effectType" type="text" value=""></div>`,
      buff: `<div class="form-group"><label>Effect Formula</label><input name="formula" type="text" value=""></div><div class="form-group"><label>Duration</label><input name="effectType" type="text" value="Until next turn"></div>`,
      debuff: `<div class="form-group"><label>Effect Formula</label><input name="formula" type="text" value=""></div><div class="form-group"><label>Duration</label><input name="effectType" type="text" value="Until next turn"></div>`,
      resource: `<div class="form-group"><label>Resource Formula</label><input name="formula" type="text" value="1"></div><div class="form-group"><label>Resource / Target</label><input name="effectType" type="text" value=""></div>`,
      utility: `<div class="form-group"><label>Effect / Roll Formula</label><input name="formula" type="text" value=""></div><div class="form-group"><label>Effect Type</label><input name="effectType" type="text" value=""></div>`
    };

    const current = name => foundry.utils.escapeHTML(existing?.[name] ?? "");

    const result = await Dialog.prompt({
      title: `Configure ${labels[actionType]} Action`,
      content: `<form>
        <div class="form-group"><label>Name</label><input name="name" type="text" value="${current("name")}"></div>
        <div class="form-group"><label>Energy Cost</label><input name="cost" type="number" min="0" value="${existing?.cost ?? 1}"></div>
        ${extraFields[actionType] ?? ""}
        <div class="form-group"><label>Target</label><input name="target" type="text" value="${current("target")}"></div>
        <div class="form-group"><label>Description</label><textarea name="description">${current("description")}</textarea></div>
        <div class="form-group"><label>Required Module</label><select name="moduleId">${moduleOptions}</select></div>
      </form>`,
      label: "Add Action",
      callback: html => ({
        name: html[0].querySelector("[name='name']").value.trim(),
        cost: Math.max(0, Number(html[0].querySelector("[name='cost']")?.value) || 0),
        formula: html[0].querySelector("[name='formula']")?.value.trim() || "",
        attackBonus: Number(html[0].querySelector("[name='attackBonus']")?.value) || 0,
        effectType: html[0].querySelector("[name='effectType']")?.value.trim() || "",
        target: html[0].querySelector("[name='target']")?.value.trim() || "",
        range: html[0].querySelector("[name='range']")?.value.trim() || "",
        description: html[0].querySelector("[name='description']")?.value.trim() || "",
        moduleId: html[0].querySelector("[name='moduleId']")?.value || null
      })
    });

    if (result?.moduleId === "__create__") {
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
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-exploration-ships", "ship") ?? {});
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return ui.notifications.warn("This action could not be found.");

    if (action.moduleId) {
      const requiredModule = (ship.modules ?? []).find(module => module.id === action.moduleId);
      if (requiredModule?.destructible && (Number(requiredModule.hp) || 0) <= 0) {
        return ui.notifications.warn(`${action.name} is disabled because ${requiredModule.name} is destroyed.`);
      }
    }

    const cost = Math.max(0, Number(action.cost) || 0);
    const available = ship.energy?.value == null
      ? (ship.crew ?? []).filter(member => member.mode === "energy").reduce((total, member) => total + getCrewEnergyContribution(member.rating), 0)
      : Number(ship.energy.value);
    if (cost > available) {
      return ui.notifications.warn(`${action.name} requires ${cost} Energy; the ship has ${available}.`);
    }

    const roleByGroup = {
      captainActions: "captain",
      shipActions: "shipwright",
      weapons: "artillerist"
    };
    const requiredRole = roleByGroup[group];
    const hasRequiredCrew = requiredRole && (ship.crew ?? []).some(member => member.role === requiredRole);
    const linkedModule = action.moduleId ? (ship.modules ?? []).find(module => module.id === action.moduleId) : null;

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

    const specialist = await getSpecialistModifier(ship, requiredRole);
    const actionType = action.actionType === "weapon" ? "attack" : (action.actionType || (action.damage ? "attack" : "utility"));

    ship.energy = { value: available - cost };
    await this.actor.setFlag("carnius-exploration-ships", "ship", ship);

    let roll = null;
    let extraRolls = [];
    let resultDetails = "";

    if (actionType === "attack") {
      const attackBonus = (Number(action.attackBonus) || 0) + specialist.modifier;
      const signedBonus = formatSignedBonus(attackBonus);
      const attackRoll = await foundry.dice.Roll.create(`1d20${signedBonus}`).evaluate();
      const damageFormula = action.formula || action.damage || "0";
      const damageRoll = await foundry.dice.Roll.create(damageFormula).evaluate();
      roll = attackRoll;
      extraRolls = [damageRoll];
      const damageType = action.effectType || action.damageType || "";
      resultDetails = `<p><strong>Attack:</strong> ${attackRoll.total} <small>(1d20 ${signedBonus})</small></p><p><strong>Damage:</strong> ${damageRoll.total}${damageType ? ` ${foundry.utils.escapeHTML(damageType)}` : ""}</p>`;
    } else if (actionType === "check") {
      const signedBonus = formatSignedBonus(specialist.modifier);
      roll = await foundry.dice.Roll.create(`1d20${signedBonus}`).evaluate();
      resultDetails = `<p><strong>Check:</strong> ${roll.total} <small>(1d20 ${signedBonus})</small></p>`;
    } else if (action.formula) {
      try {
        roll = await foundry.dice.Roll.create(action.formula).evaluate();
        resultDetails = `<p><strong>Roll / Result:</strong> ${roll.total} <small>(${foundry.utils.escapeHTML(action.formula)})</small></p>`;
      } catch (error) {
        resultDetails = `<p><strong>Configuration:</strong> ${foundry.utils.escapeHTML(action.formula)}</p>`;
      }
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      flavor: `${action.name}${specialist.member ? ` — ${specialist.member.ability?.toUpperCase()} ${formatSignedBonus(specialist.modifier)}` : ""}`,
      content: `<div class="carnius-action"><h3>${foundry.utils.escapeHTML(action.name)}</h3>${action.target ? `<p><strong>Target:</strong> ${foundry.utils.escapeHTML(action.target)}</p>` : ""}${resultDetails}<p><strong>Energy:</strong> ${cost}</p>${action.description ? `<p>${foundry.utils.escapeHTML(action.description)}</p>` : ""}</div>`,
      rolls: roll ? [roll, ...extraRolls] : extraRolls
    });
  }

  async _openCrew(id) {
    const ship = this.actor.getFlag("carnius-exploration-ships", "ship") ?? {};
    const member = (ship.crew ?? []).find(entry => entry.id === id);
    if (!member?.actorUuid) return;

    const actor = await fromUuid(member.actorUuid);
    if (!actor) return ui.notifications.warn("The linked crew Actor could not be found.");
    actor.sheet.render(true);
  }

  async _setCrewRating(id, rating) {
    await this._updateShip(ship => {
      const member = (ship.crew ?? []).find(entry => entry.id === id);
      if (member) member.rating = Math.max(0, Number(rating) || 0);
    });
  }

  async _setCrewRole(id, role) {
    if (!["crew", "captain", "shipwright", "artillerist"].includes(role)) role = "crew";

    await this._updateShip(ship => {
      ship.crew ??= [];
      const member = ship.crew.find(entry => entry.id === id);
      if (!member) return;

      if (role !== "crew") {
        for (const other of ship.crew) {
          if (other.id !== id && other.role === role) other.role = "crew";
        }
      }
      member.role = role;
      if (role === "crew") member.ability = undefined;
    });
  }

  async _setCrewAbility(id, ability) {
    if (!["str", "dex", "con", "int", "wis", "cha"].includes(ability)) return;
    await this._updateShip(ship => {
      const member = (ship.crew ?? []).find(entry => entry.id === id);
      if (member) member.ability = ability;
    });
  }

  async _editAction(group, id) {
    const ship = this.actor.getFlag("carnius-exploration-ships", "ship") ?? {};
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return;

    const actionType = action.actionType === "weapon" ? "attack" : (action.actionType || (action.damage ? "attack" : "utility"));
    const result = await this._configureTypedAction(actionType, action);
    if (!result?.name) return;

    await this._updateShip(currentShip => {
      const index = (currentShip[group] ?? []).findIndex(entry => entry.id === id);
      if (index >= 0) currentShip[group][index] = { id, actionType, ...result };
    });
  }

  async _addModule(existing = null) {
    const result = await Dialog.prompt({
      title: existing ? "Edit Module" : "Create Module",
      content: `<form>
        <div class="form-group"><label>Module Name</label><input name="name" type="text" value="${foundry.utils.escapeHTML(existing?.name || "")}" placeholder="Engines"></div>
        <div class="form-group"><label>Destructible Module</label><select name="destructible"><option value="true" ${existing?.destructible !== false ? "selected" : ""}>Yes</option><option value="false" ${existing?.destructible === false ? "selected" : ""}>No</option></select></div>
        <div class="form-group"><label>Maximum Health</label><input name="maxHp" type="number" min="0" value="${existing?.maxHp ?? 10}"></div>
        <div class="form-group"><label>Automated</label><select name="automated"><option value="false" ${existing?.automated === true ? "" : "selected"}>No</option><option value="true" ${existing?.automated === true ? "selected" : ""}>Yes</option></select></div>
      </form>`,
      label: existing ? "Save Module" : "Create Module",
      callback: html => ({
        name: html[0].querySelector("[name='name']").value.trim(),
        destructible: html[0].querySelector("[name='destructible']").value === "true",
        maxHp: Math.max(0, Number(html[0].querySelector("[name='maxHp']").value) || 0),
        automated: html[0].querySelector("[name='automated']")?.value === "true",
      })
    });

    if (!result?.name) return;

    await this._updateShip(ship => {
      ship.modules ??= [];
      if (existing) {
        const module = ship.modules.find(entry => entry.id === existing.id);
        if (module) {
          module.name = result.name;
          module.destructible = result.destructible;
          module.maxHp = result.destructible ? result.maxHp : 0;
          module.hp = result.destructible ? Math.min(module.hp ?? result.maxHp, module.maxHp) : result.maxHp;
          module.automated = result.automated;
        }
      } else {
        ship.modules.push({ id: foundry.utils.randomID(), name: result.name, destructible: result.destructible, maxHp: result.destructible ? result.maxHp : 0, hp: result.destructible ? result.maxHp : 0, automated: result.automated });
      }
    });
  }

  async _editModule(id) {
    const ship = this.actor.getFlag("carnius-exploration-ships", "ship") ?? {};
    const module = (ship.modules ?? []).find(entry => entry.id === id);
    if (module) await this._addModule(module);
  }

  async _damageModule(id) {
    const result = await Dialog.prompt({
      title: "Damage Module",
      content: `<form><div class="form-group"><label>Damage Amount</label><input name="amount" type="number" min="1" value="1"></div></form>`,
      label: "Apply Damage",
      callback: html => Math.max(1, Number(html[0].querySelector("[name='amount']").value) || 1)
    });
    if (!result) return;

    await this._updateShip(ship => {
      const module = (ship.modules ?? []).find(entry => entry.id === id);
      if (module?.destructible) module.hp = Math.max(0, (Number(module.hp) || 0) - result);
    });
  }

  async _repairModule(id) {
    const result = await Dialog.prompt({
      title: "Repair Module",
      content: `<form><div class="form-group"><label>Repair Amount</label><input name="amount" type="number" min="1" value="1"></div></form>`,
      label: "Apply Repair",
      callback: html => Math.max(1, Number(html[0].querySelector("[name='amount']").value) || 1)
    });
    if (!result) return;

    await this._updateShip(ship => {
      const module = (ship.modules ?? []).find(entry => entry.id === id);
      if (module?.destructible) module.hp = Math.min(module.maxHp, (Number(module.hp) || 0) + result);
    });
  }

  async _removeModule(id) {
    await this._updateShip(ship => {
      ship.modules = (ship.modules ?? []).filter(module => module.id !== id);
      for (const group of ["captainActions", "shipActions", "weapons"] ) {
        for (const action of (ship[group] ?? [])) {
          if (action.moduleId === id) action.moduleId = null;
        }
      }
    });
  }

  async _createLinkedModule(moduleId) {
    const result = await Dialog.prompt({
      title: "Create Custom Module",
      content: `<form><div class="form-group"><label>Module Name</label><input name="name" type="text" placeholder="Engines"></div><div class="form-group"><label>Destructible</label><select name="destructible"><option value="true">Yes</option><option value="false">No</option></select></div><div class="form-group"><label>Maximum Health</label><input name="maxHp" type="number" min="0" value="10"></div><div class="form-group"><label>Automated</label><select name="automated"><option value="false">No</option><option value="true">Yes</option></select></div></form>`,
      label: "Create Module",
      callback: html => ({
        name: html[0].querySelector("[name='name']").value.trim(),
        destructible: html[0].querySelector("[name='destructible']").value === "true",
        automated: html[0].querySelector("[name='automated']").value === "true",
        maxHp: Math.max(0, Number(html[0].querySelector("[name='maxHp']").value) || 0)
      })
    });

    if (!result?.name) return false;

    await this._updateShip(ship => {
      ship.modules ??= [];
      ship.modules.push({ id: moduleId, name: result.name, destructible: result.destructible, automated: result.automated, maxHp: result.destructible ? result.maxHp : 0, hp: result.destructible ? result.maxHp : 0 });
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

function getCrewEnergyContribution(rating) {
  const value = Number(rating) || 0;
  if (value < 1) return 0;
  return Math.floor((value - 1) / 5) + 1;
}

async function getSpecialistModifier(ship, role) {
  const member = (ship.crew ?? []).find(entry => entry.role === role);
  if (!member) return { modifier: 0, member: null };

  let modifier = 0;
  if (member.actorUuid) {
    const actor = await fromUuid(member.actorUuid);
    const ability = member.ability || "wis";
    modifier = Number(actor?.system?.abilities?.[ability]?.mod ?? 0);
  }

  return { modifier, member };
}

function formatSignedBonus(value) {
  const number = Number(value) || 0;
  return number >= 0 ? `+${number}` : `${number}`;
}
