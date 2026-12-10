import { supabase } from "../config/supabase.js";

export async function gestionarMesas(session, action = "read", data = {}) {
    const { data: state, error } = await supabase.rpc("gestionar_mesas", {
        p_codigo: session.collectionCode,
        p_usuario: session.userId,
        p_accion: action,
        p_datos: data
    });
    if (error) {
        if (error.code === "PGRST202" || error.code === "42883") {
            throw new Error("Las mesas aún no están habilitadas en esta colección. Falta aplicar la configuración de la base de datos.");
        }
        throw new Error(error.message);
    }
    return state;
}
