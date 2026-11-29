const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

class CarniusShipSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["carnius-ships", "dnd5e", "sheet", "actor", "vehicle"],
    position: { width: 760, height: 780 },
    window: { resizable: true },
    form: {
      submitOnChange: true,
      closeOnSubmit: false
    }
  };

  static PARTS = {
    sheet: {
      template: "modules/carnius-ships/templates/ship-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const ship = this.actor.getFlag("carnius-ships", "ship") ?? {};

    context.system = this.actor.system;
    context.ship = foundry.utils.mergeObject({
      armorClass: 10,
      hp: { value: 0, max: 0, temp: 0 },
      speed: 0,
      shields: { value: 0, max: 0 },
      resistances: "",
      crewMode: "energy",
      crew: [],
      captainActions: [],
      shipActions: [],
      weapons: []
    }, ship, { inplace: false });

    context.actionGroups = {
      captainActions: { key: "captainActions", title: "Captain Actions", icon: "fa-anchor" },
      shipActions: { key: "shipActions", title: "Ship Actions", icon: "fa-gears" },
      weapons: { key: "weapons", title: "Weapons", icon: "fa-crosshairs" }
    };

    context.energyCrewCount = context.ship.crew.filter(crew => crew.mode === "energy").length;
    context.somaticCrewCount = context.ship.crew.filter(crew => crew.mode === "somatic").length;
    return context;
  }

  _onRender(context, options) {
    super._onRender(context, options);

    this.element.querySelectorAll("[data-field]").forEach(input => {
      input.addEventListener("change", this._onStatChange.bind(this));
    });

    this.element.querySelectorAll("[data-action]").forEach(button => {
      button.addEventListener("click", this._onSheetAction.bind(this));
    });
  }

  async _onStatChange(event) {
    const input = event.currentTarget;
    const value = input.type === "number" ? Number(input.value) : input.value;
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-ships", "ship") ?? {});
    foundry.utils.setProperty(ship, input.dataset.field, value);
    await this.actor.setFlag("carnius-ships", "ship", ship);
  }

  async _onSheetAction(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const action = button.dataset.action;

    if (action === "addCrew") return this._addCrew();
    if (action === "removeCrew") return this._removeCrew(button.dataset.crewId);
    if (action === "setCrewMode") return this._toggleCrewMode(button.dataset.crewId);
    if (action === "addAction") return this._addAction(button.dataset.group);
    if (action === "removeAction") return this._removeAction(button.dataset.group, button.dataset.actionId);
    if (action === "useAction") return this._useAction(button.dataset.group, button.dataset.actionId);
  }

  async _updateShip(mutator) {
    const ship = foundry.utils.deepClone(this.actor.getFlag("carnius-ships", "ship") ?? {});
    await mutator(ship);
    await this.actor.setFlag("carnius-ships", "ship", ship);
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
    await this._updateShip(ship => {
      if (id) {
        const member = (ship.crew ?? []).find(entry => entry.id === id);
        if (member) member.mode = member.mode === "energy" ? "somatic" : "energy";
      } else {
        ship.crewMode = ship.crewMode === "energy" ? "somatic" : "energy";
      }
    });
  }

  async _addAction(group) {
    const result = await Dialog.prompt({
      title: `Add ${group === "weapons" ? "Weapon" : "Action"}`,
      content: `<form><div class="form-group"><label>Name</label><input name="name" type="text"></div><div class="form-group"><label>Description</label><textarea name="description"></textarea></div></form>`,
      label: "Add",
      callback: html => ({ name: html[0].querySelector("[name='name']").value.trim(), description: html[0].querySelector("[name='description']").value.trim() })
    });
    if (!result?.name) return;

    await this._updateShip(ship => {
      ship[group] ??= [];
      ship[group].push({ id: foundry.utils.randomID(), name: result.name, description: result.description });
    });
  }

  async _removeAction(group, id) {
    await this._updateShip(ship => { ship[group] = (ship[group] ?? []).filter(action => action.id !== id); });
  }

  async _useAction(group, id) {
    const ship = this.actor.getFlag("carnius-ships", "ship") ?? {};
    const action = (ship[group] ?? []).find(entry => entry.id === id);
    if (!action) return;

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `<div class="carnius-action"><h3>${foundry.utils.escapeHTML(action.name)}</h3>${action.description ? `<p>${foundry.utils.escapeHTML(action.description)}</p>` : ""}</div>`
    });
  }
}

Hooks.once("init", () => {
  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    foundry.documents.Actor,
    "carnius-ships",
    CarniusShipSheet,
    {
      label: "Carnius Special Vehicle",
      types: ["vehicle"]
    }
  );

  loadTemplates(["modules/carnius-ships/templates/ship-sheet.hbs"]);

  CONFIG.Actor.sheetClasses.vehicle["carnius-ships.CarniusShipSheet"] = {
    id: "CarniusShipSheet",
    label: "Carnius Special Vehicle",
    cls: CarniusShipSheet
  };
});
