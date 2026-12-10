import { gestionarMesas } from "../services/tables.service.js";

export function inicializarMesas(session, obtenerJuegos) {
    const dialog = document.createElement("dialog");
    dialog.className = "tables-dialog";
    dialog.setAttribute("aria-labelledby", "tablesTitle");
    dialog.innerHTML = `
        <header class="tables-header">
            <h2 id="tablesTitle">Mesas de la colección</h2>
            <button type="button" data-close aria-label="Cerrar mesas">✕</button>
        </header>
        <p data-message role="status" aria-live="polite"></p>
        <div data-content></div>
    `;
    document.body.append(dialog);
    const content = dialog.querySelector("[data-content]");
    const message = dialog.querySelector("[data-message]");
    let state = null;
    let selectedTable = null;
    let selectedGame = null;
    let additionId = null;
    let busy = false;
    let refreshTimer;

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(label, action) {
        const node = element("button", label);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
    }

    function cover(entry) {
        const frame = element("div", undefined, "table-cover");
        const placeholder = () => {
            const empty = element("div", undefined, "table-cover-placeholder");
            const dice = element("span", "🎲");
            dice.setAttribute("aria-hidden", "true");
            empty.append(dice, element("small", entry ? "Sin imagen" : "Mesa sin juegos"));
            frame.replaceChildren(empty);
        };
        const game = entry && obtenerJuegos().find(game => Number(game.id) === Number(entry.game));
        const url = String(game?.image_url ?? "").trim();
        if (!url || !/^https?:\/\//i.test(url)) {
            placeholder();
            return frame;
        }
        const image = element("img");
        image.alt = entry.name;
        image.loading = "lazy";
        image.addEventListener("error", placeholder, {once: true});
        image.src = url;
        frame.append(image);
        return frame;
    }

    function duration(minutes) {
        if (minutes < 60) return `${minutes} min`;
        const rest = minutes % 60;
        return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
    }

    function estimate(entries) {
        const unknown = entries.some(entry => !(Number(entry.minutes) > 0));
        const total = entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.minutes) || 0), 0);
        if (unknown) return total ? `Al menos ${duration(total)} · faltan duraciones` : "Duración desconocida";
        return duration(total);
    }

    async function load(action = "read", data = {}) {
        if (busy) return;
        busy = true;
        content.inert = true;
        message.textContent = action === "read" ? "Actualizando mesas…" : "Guardando…";
        try {
            state = await gestionarMesas(session, action, data);
            message.textContent = "";
            if (selectedTable > state.count) selectedTable = null;
            if (action === "add") selectedGame = null;
            render();
        } catch (error) {
            message.textContent = error.message;
            if (!content.childElementCount) {
                content.replaceChildren(button("Reintentar", () => load()));
            }
        } finally {
            busy = false;
            content.inert = false;
        }
    }

    function render() {
        content.replaceChildren();
        if (selectedGame) {
            content.append(element("p", `Elige dónde agregar «${selectedGame.objectname}». Se añadirá al final y quedarás apuntado.`));
            content.append(button("Cancelar selección", () => {
                selectedGame = null;
                render();
            }));
        }
        const settings = element("details");
        settings.append(element("summary", "Configurar mesas"));
        const form = element("form");
        const label = element("label", "Mesas disponibles ");
        const count = element("input");
        count.type = "number";
        count.min = "1";
        count.max = "100";
        count.step = "1";
        count.required = true;
        count.value = state.count;
        label.append(count);
        const save = element("button", "Guardar cantidad");
        save.type = "submit";
        form.append(label, save);
        form.addEventListener("submit", event => {
            event.preventDefault();
            if (form.reportValidity()) load("configure", {count: Number(count.value)});
        });
        settings.append(form, element("p", "Para quitar una mesa, primero retira todos sus juegos."));
        content.append(settings, button("Actualizar mesas", () => load()));

        const occupied = new Set(state.entries.map(entry => entry.table)).size;
        content.append(element("p", `${occupied} de ${state.count} mesas con juegos programados`));
        const grid = element("div", undefined, "tables-grid");
        let expandedCard = null;
        for (let number = 1; number <= state.count; number++) {
            const entries = state.entries.filter(entry => entry.table === number);
            const card = element("section", undefined, "table-summary");
            const collage = element("div", undefined, "table-collage");
            const previews = entries.slice(0, 4);
            collage.dataset.count = String(previews.length || 1);
            if (previews.length) {
                previews.forEach(entry => collage.append(cover(entry)));
            } else {
                collage.append(cover(null));
            }
            card.append(
                collage,
                element("h3", `Mesa ${number}`),
                element("p", `${entries.length} juegos · ${estimate(entries)}`)
            );
            const viewButton = button(selectedGame ? "Agregar aquí" : "Ver juegos y participantes", () => {
                if (selectedGame) {
                    selectedTable = number;
                    load("add", {table: number, game: selectedGame.id, request: additionId});
                } else {
                    selectedTable = selectedTable === number ? null : number;
                    render();
                }
            });
            if (!selectedGame) {
                const expanded = selectedTable === number;
                viewButton.setAttribute("aria-expanded", String(expanded));
                viewButton.setAttribute("aria-controls", "tableSchedule");
                viewButton.className = "table-schedule-toggle";
            }
            card.append(viewButton);
            grid.append(card);
            if (selectedTable === number) expandedCard = card;
        }
        content.append(grid);
        if (selectedTable === null) return;
        const queue = element("section", undefined, "table-queue");
        queue.id = "tableSchedule";
        queue.append(element("h3", `Cronograma de la mesa ${selectedTable}`));
        queue.append(element("p", "La espera suma la duración de los juegos anteriores. Los tiempos se recalculan al retirar juegos."));
        const entries = state.entries.filter(entry => entry.table === selectedTable);
        if (!entries.length) queue.append(element("p", "Esta mesa todavía no tiene juegos."));
        entries.forEach((entry, index) => {
            const card = element("article", undefined, "table-entry");
            const joined = entry.members.some(member => Number(member.id) === session.userId);
            const full = Number(entry.capacity) > 0 && entry.members.length >= Number(entry.capacity);
            const info = element("div", undefined, "table-entry-info");
            info.append(
                element("h4", `${index + 1}. ${entry.name}`),
                element("p", `Duración estimada · ${estimate([entry])}`),
                element("p", index === 0 ? "Primero en la cola" : `Espera estimada · ${estimate(entries.slice(0, index))}`),
                element("p", `Participantes · ${entry.members.length}${Number(entry.capacity) > 0 ? ` de ${entry.capacity}` : ""}`),
                element("p", entry.members.map(member => member.name).join(", ") || "Todavía no hay participantes.")
            );
            const actions = element("div", undefined, "table-entry-actions");
            const join = button(joined ? "Salir" : full ? "Completo" : "Unirme", () => {
                load(joined ? "leave" : "join", {entry: entry.id});
            });
            join.disabled = full && !joined;
            join.className = joined ? "table-leave-button" : "table-join-button";
            const finish = button("Terminar juego", () => {
                if (window.confirm(`¿Retirar «${entry.name}» de la cola de la mesa ${selectedTable}?`)) {
                    load("finish", {entry: entry.id});
                }
            });
            finish.className = "table-finish-button";
            actions.append(finish, join);
            card.append(cover(entry), info, actions);
            queue.append(card);
        });
        expandedCard.after(queue);
    }

    function open(game = null) {
        if (busy) return;
        selectedGame = game;
        additionId = game ? crypto.randomUUID() : null;
        selectedTable = null;
        content.replaceChildren();
        if (!dialog.open) dialog.showModal();
        load();
        clearInterval(refreshTimer);
        refreshTimer = setInterval(() => {
            if (dialog.open && !document.hidden && !dialog.querySelector("details[open]")) load();
        }, 15000);
    }
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    let pointerStartedOutside = false;
    function outsideDialog(event) {
        const bounds = dialog.getBoundingClientRect();
        return event.clientX < bounds.left || event.clientX > bounds.right
            || event.clientY < bounds.top || event.clientY > bounds.bottom;
    }
    dialog.addEventListener("pointerdown", event => {
        pointerStartedOutside = event.target === dialog && outsideDialog(event);
    });
    dialog.addEventListener("click", event => {
        if (pointerStartedOutside && event.target === dialog && outsideDialog(event)) {
            dialog.close();
        }
        pointerStartedOutside = false;
    });
    dialog.addEventListener("close", () => clearInterval(refreshTimer));
    document.getElementById("btnViewTables").addEventListener("click", () => open());
    return open;
}
