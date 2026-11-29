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
      crew: [],
      captainActions: [],
      shipActions: [],
      weapons: []
    }, ship, { inplace: false });

    context.ship = await this._prepareCrewLinks(rawShip);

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
        role: ["crew", "captain", "shipwright", "artillerist"].includes(member.role) ? member.role : "crew"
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
      button.addEventListener("click", this._onSheetAction.bind(this));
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
    if (action === "useAction") return this._useAction(button.dataset.group, button.dataset.actionId);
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

  async _configureTypedAction(actionType) {
    const labels = {
      attack: "Attack", heal: "Healing", movement: "Movement", repair: "Repair",
      defense: "Defense", check: "Ability Check", buff: "Buff", debuff: "Debuff",
      resource: "Resource", utility: "Utility"
    };

    const extraFields = {
      attack: `<div class="form-group"><label>Attack Bonus</label><input name="attackBonus" type="number" value="0"></div><div class="form-group"><label>Damage Formula</label><input name="formula" type="text" value="1d10"></div><div class="form-group"><label>Damage Type</label><input name="effectType" type="text" value="Force"></div><div class="form-group"><label>Range</label><input name="range" type="text" placeholder="120 ft"></div>`,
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

    const result = await Dialog.prompt({
      title: `Configure ${labels[actionType]} Action`,
      content: `<form>
        <div class="form-group"><label>Name</label><input name="name" type="text"></div>
        <div class="form-group"><label>Energy Cost</label><input name="cost" type="number" min="0" value="1"></div>
        ${extraFields[actionType] ?? ""}
        <div class="form-group"><label>Target</label><input name="target" type="text" value=""></div>
        <div class="form-group"><label>Description</label><textarea name="description"></textarea></div>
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
        description: html[0].querySelector("[name='description']")?.value.trim() || ""
      })
    });

    return result;
  }

  async _removeAction(group, id) {
    await this._updateShip(ship => {
      ship[group] = (ship[group] ?? []).filter(action => action.id !== id);
    });
  }

  async _useAction(group, id) {
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-exploration-ships", "ship") ?? {});
    const requiredRoles = {
      captainActions: ["captain", "Captain"],
      shipActions: ["shipwright", "Shipwright"],
      weapons: ["artillerist", "Artillerist"]
    };
    const [requiredRole, requiredLabel] = requiredRoles[group] ?? [null, null];

    if (requiredRole && !(ship.crew ?? []).some(member => member.role === requiredRole)) {
      return ui.notifications.warn(`Assign a ${requiredLabel} to use this category.`);
    }

    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return;

    const cost = Math.max(0, Number(action.cost) || 0);
    const available = Number(ship.energy?.value ?? 0);
    if (cost > available) {
      return ui.notifications.warn(`${action.name} requires ${cost} Energy; the ship has ${available}.`);
    }

    ship.energy = { value: available - cost };
    await this.actor.setFlag("carnius-exploration-ships", "ship", ship);

    if (group === "weapons" && (action.actionType === "attack" || action.damage)) {
      const attackBonus = Number(action.attackBonus) || 0;
      const signedBonus = attackBonus >= 0 ? `+${attackBonus}` : `${attackBonus}`;
      const attackRoll = await new Roll(`1d20${signedBonus}`).evaluate();
      const damageFormula = action.formula || action.damage || "0";
      const damageType = action.effectType || action.damageType || "";
      const damageRoll = await new Roll(damageFormula).evaluate();
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: `${action.name}${action.range ? ` — Range ${foundry.utils.escapeHTML(action.range)}` : ""}`,
        content: `<div class="carnius-action"><h3>${foundry.utils.escapeHTML(action.name)}</h3><p><strong>Attack:</strong> ${attackRoll.total}</p><p><strong>Damage:</strong> ${damageRoll.total}${damageType ? ` ${foundry.utils.escapeHTML(damageType)}` : ""}</p><p><strong>Energy:</strong> ${cost}</p></div>`,
        rolls: [attackRoll, damageRoll]
      });
      return;
    }

    const actionType = action.actionType === "weapon" ? "attack" : (action.actionType || (action.damage ? "attack" : "utility"));
    const typeLabels = {
      attack: "Attack", heal: "Healing", movement: "Movement", repair: "Repair",
      defense: "Defense", check: "Ability Check", buff: "Buff", debuff: "Debuff",
      resource: "Resource", utility: "Utility"
    };

    let roll = null;
    let resultDetails = "";
    if (actionType === "attack") {
      const attackBonus = Number(action.attackBonus) || 0;
      const signedBonus = attackBonus >= 0 ? `+${attackBonus}` : `${attackBonus}`;
      const attackRoll = await new Roll(`1d20${signedBonus}`).evaluate();
      const damageRoll = await new Roll(action.formula || "0").evaluate();
      roll = damageRoll;
      resultDetails = `<p><strong>Attack:</strong> ${attackRoll.total} <small>(1d20 ${signedBonus})</small></p><p><strong>Effect:</strong> ${damageRoll.total}${action.effectType ? ` ${foundry.utils.escapeHTML(action.effectType)}` : ""}</p>`;
    } else if (action.formula) {
      try {
        roll = await new Roll(action.formula).evaluate();
        resultDetails = `<p><strong>Roll / Result:</strong> ${roll.total} <small>(${foundry.utils.escapeHTML(action.formula)})</small></p>`;
      } catch (error) {
        resultDetails = `<p><strong>Configuration:</strong> ${foundry.utils.escapeHTML(action.formula)}</p>`;
      }
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      flavor: `${typeLabels[actionType]} Action`,
      content: `<div class="carnius-action"><h3>${foundry.utils.escapeHTML(action.name)}</h3><p><strong>Type:</strong> ${typeLabels[actionType]}</p>${action.target ? `<p><strong>Target:</strong> ${foundry.utils.escapeHTML(action.target)}</p>` : ""}${action.effectType ? `<p><strong>Effect:</strong> ${foundry.utils.escapeHTML(action.effectType)}</p>` : ""}${resultDetails}<p><strong>Energy:</strong> ${cost}</p>${action.description ? `<p>${foundry.utils.escapeHTML(action.description)}</p>` : ""}</div>`,
      rolls: roll ? [roll] : []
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
    });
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
