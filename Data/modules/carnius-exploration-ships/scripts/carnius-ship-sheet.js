const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

class CarniusShipSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["carnius-exploration-ships", "dnd5e", "sheet", "actor", "vehicle"],
    position: { width: 760, height: 780 },
    window: { resizable: true },
    form: {
      submitOnChange: true,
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
      captainActions: { key: "captainActions", title: "Captain Actions", icon: "fa-anchor" },
      shipActions: { key: "shipActions", title: "Ship Actions", icon: "fa-gears" },
      weapons: { key: "weapons", title: "Weapons", icon: "fa-crosshairs" }
    };

    context.energyCrewCount = context.ship.crew.filter(crew => crew.mode === "energy").length;
    context.somaticCrewCount = context.ship.crew.filter(crew => crew.mode === "somatic").length;
    context.energyMax = context.energyCrewCount;
    const storedEnergy = context.ship.energy?.value;
    const energyValue = storedEnergy == null ? context.energyMax : Math.max(0, Math.min(Number(storedEnergy), context.energyMax));
    context.ship.energy = { value: energyValue };

    return context;
  }

  async _prepareCrewLinks(ship) {
    const crew = await Promise.all((ship.crew ?? []).map(async member => {
      if (!member.actorUuid) return { ...member, linked: false };
      const actor = await fromUuid(member.actorUuid);
      if (!actor) return { ...member, linked: true, missing: true };
      return {
        ...member,
        name: actor.name,
        img: actor.img,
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
        role: "",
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

    this.element.querySelectorAll("[data-action]").forEach(button => {
      button.addEventListener("click", this._onSheetAction.bind(this));
    });

    this.element.querySelectorAll("[data-crew-role]").forEach(input => {
      input.addEventListener("change", event => {
        this._setCrewRole(event.currentTarget.dataset.crewRole, event.currentTarget.value);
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
        <div class="form-group"><label>Role</label><input name="role" type="text"></div>
        <div class="form-group"><label>Mode</label><select name="mode"><option value="energy">Energy</option><option value="somatic">Somatic</option></select></div>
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
          role: root.querySelector("[name='role']").value.trim(),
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
      ship.crew.push({ id: foundry.utils.randomID(), name: member.name, role: member.role, mode: member.mode, img: member.img ?? "", actorUuid: member.actorUuid ?? "" });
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
    await this._updateShip(ship => {
      const energyMax = (ship.crew ?? []).filter(member => member.mode === "energy").length;
      ship.energy = { value: energyMax };
    });
  }

  async _addAction(group) {
    const result = await Dialog.prompt({
      title: `Add ${group === "weapons" ? "Weapon" : "Action"}`,
      content: `<form>
        <div class="form-group"><label>Name</label><input name="name" type="text"></div>
        <div class="form-group"><label>Energy Cost</label><input name="cost" type="number" min="0" value="1"></div>
        <div class="form-group"><label>Description</label><textarea name="description"></textarea></div>
      </form>`,
      label: "Add",
      callback: html => ({
        name: html[0].querySelector("[name='name']").value.trim(),
        cost: Math.max(0, Number(html[0].querySelector("[name='cost']").value) || 0),
        description: html[0].querySelector("[name='description']").value.trim()
      })
    });
    if (!result?.name) return;

    await this._updateShip(ship => {
      ship[group] ??= [];
      ship[group].push({ id: foundry.utils.randomID(), name: result.name, cost: result.cost, description: result.description });
    });
  }

  async _removeAction(group, id) {
    await this._updateShip(ship => { ship[group] = (ship[group] ?? []).filter(action => action.id !== id); });
  }

  async _useAction(group, id) {
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-exploration-ships", "ship") ?? {});
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return;

    const cost = Math.max(0, Number(action.cost) || 0);
    const available = Number(ship.energy?.value ?? 0);
    if (cost > available) {
      return ui.notifications.warn(`${action.name} requires ${cost} Energy; the ship has ${available}.`);
    }

    ship.energy = { value: available - cost };
    await this.actor.setFlag("carnius-exploration-ships", "ship", ship);

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `<div class="carnius-action"><h3>${foundry.utils.escapeHTML(action.name)}</h3><p><strong>Energy:</strong> ${cost}</p>${action.description ? `<p>${foundry.utils.escapeHTML(action.description)}</p>` : ""}</div>`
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

  async _setCrewRole(id, role) {
    await this._updateShip(ship => {
      const member = (ship.crew ?? []).find(entry => entry.id === id);
      if (member) member.role = role;
    });
  }

  get template() {
    return "modules/carnius-exploration-ships/templates/ship-sheet.hbs";
  }

  get isEditable() {
    return this.actor.isOwner;
  }

  getData(options) {
    const data = super.getData(options);
    data.config = CONFIG["carnius-exploration-ships"];
    return data;
  }
}

export default CarniusShipSheet;
