export const REMOTE_PROJECT_ID = process.env.NEXT_PUBLIC_VALUEON_PROJECT_ID || "default";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SUPABASE_TABLE = process.env.NEXT_PUBLIC_SUPABASE_PROJECTS_TABLE || "valueon_projects";

export function getSupabaseConfig() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
    if (!/^[a-zA-Z0-9_]+$/.test(SUPABASE_TABLE)) {
        console.error("NEXT_PUBLIC_SUPABASE_PROJECTS_TABLE must contain only letters, numbers, and underscores.");
        return null;
    }
    return { url: SUPABASE_URL.replace(/\/$/, ""), key: SUPABASE_ANON_KEY, table: SUPABASE_TABLE };
}

export function getSupabaseHeaders(contentType = false) {
    const config = getSupabaseConfig();
    if (!config) return null;
    return {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        ...(contentType ? { "Content-Type": "application/json" } : {}),
    };
}

export class HouseholdAdminSetupError extends Error {}

export async function householdAdminRequest<T>(
    endpoint: "login" | "save" | "pin_configured" | "update_pin",
    body: object,
    signal?: AbortSignal,
): Promise<T> {
    const config = getSupabaseConfig();
    const headers = getSupabaseHeaders(true);
    if (!config || !headers || config.table !== "valueon_projects") {
        throw new HouseholdAdminSetupError("관리자 인증에 필요한 ValueOn Supabase 설정을 확인해 주세요.");
    }
    const response = await fetch(`${config.url}/rest/v1/rpc/valueon_household_admin_${endpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...body, p_project_id: REMOTE_PROJECT_ID }),
        cache: "no-store",
        signal,
    });
    if (response.status === 404) {
        const isPinSettings = endpoint === "pin_configured" || endpoint === "update_pin";
        throw new HouseholdAdminSetupError(isPinSettings
            ? "운영 Supabase에 앱 내 PIN 설정용 SQL을 먼저 적용해 주세요."
            : "Supabase에 관리자 인증 기능이 설치되어 있지 않습니다. 프로젝트 소유자가 인증 SQL을 적용하고 PIN을 설정해야 합니다.");
    }
    if (!response.ok) throw new Error("Household admin request failed");
    return response.json() as Promise<T>;
}
