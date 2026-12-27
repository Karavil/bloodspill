import { isRandom } from "./judge-value.ts";

export type TokenRule = {
  label: string;
  hints: readonly string[];
  pattern: RegExp;
  accepts?: (value: string) => boolean;
};

export const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\x1b\[[0-9;]*m|\\[nrt]|%[0-9A-Fa-f]{2}))`;

const token = (
  label: string,
  hints: readonly string[],
  source: string,
  accepts: TokenRule["accepts"] = isRandom,
): TokenRule => ({ label, hints, pattern: new RegExp(START + "(?:" + source + ")", "g"), accepts });

const always = () => true;

export const TOKEN_RULES: readonly TokenRule[] = [
  {
    label: "AGE_SECRET_KEY",
    hints: ["AGE-SECRET-KEY-", "age-secret-key-"],
    pattern: /AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]{20,}/gi,
  },
  token("JWT", ["eyJ"], String.raw`eyJ[\w-]{8,}\.[\w-]*(?:\.[\w-]*){1,3}`, (value) => value.length >= 40),
  token("GITHUB_TOKEN", ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"], String.raw`gh[pousr]_[\w.-]{20,}|github_pat_\w{20,}`),
  token("GITLAB_TOKEN", ["gl"], String.raw`gl(?:pat|ptt|dt|rt|cbt|soat|ft)-[\w.-]{20,}`),
  token("ANTHROPIC_KEY", ["sk-ant-"], String.raw`sk-ant-[\w-]{20,}`),
  token("OPENROUTER_KEY", ["sk-or-"], String.raw`sk-or-[\w-]{20,}`),
  token("OPENAI_KEY", ["sk-"], String.raw`sk-[\w-]{20,}`),
  token("STRIPE_KEY", ["k_live_", "k_test_"], String.raw`[sr]k_(?:live|test)_[A-Za-z0-9]{16,}`),
  token("WEBHOOK_SECRET", ["whsec_"], String.raw`whsec_[A-Za-z0-9+/=_-]{16,}`),
  token("SLACK_TOKEN", ["xox", "xapp-"], String.raw`xox[a-z](?:\.xox[a-z])?-[\w-]{10,}|xapp-[\w-]{20,}`),
  {
    label: "SLACK_WEBHOOK",
    hints: ["hooks.slack.com/"],
    pattern: /(?<=hooks\.slack\.com\/(?:services|workflows|triggers)\/)[\w/-]{16,}/g,
    accepts: (value) => value.split("/").some(isRandom),
  },
  {
    label: "DISCORD_WEBHOOK",
    hints: ["/api/webhooks/"],
    pattern: /(?<=discord(?:app)?\.com\/api\/webhooks\/)\d+\/[\w-]{20,}/g,
  },
  token("AWS_ACCESS_KEY_ID", ["AKIA", "ASIA"], String.raw`(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])`, (value) => !value.endsWith("EXAMPLE")),
  token("AWS_SESSION_TOKEN", ["IQoJb3JpZ2lu", "oGZXIvYXdz"], String.raw`(?:IQoJb3JpZ2lu|F[wQ]oGZXIvYXdz)[A-Za-z0-9+/=]{40,}`),
  token("GOOGLE_API_KEY", ["AIza"], String.raw`AIza[\w-]{35}`),
  token("GOOGLE_OAUTH_TOKEN", ["ya29.", "GOCSPX-"], String.raw`ya29\.[\w.-]{20,}|GOCSPX-[\w-]{20,}`),
  token("PLANETSCALE_TOKEN", ["pscale_"], String.raw`pscale_(?:tkn|pw|oauth|app_secret)_[\w.-]{16,}`),
  token("RENDER_KEY", ["rnd_"], String.raw`rnd_[A-Za-z0-9]{16,}`),
  token("LINEAR_KEY", ["lin_"], String.raw`lin_(?:api|oauth|wh)_[A-Za-z0-9]{16,}`),
  token("CAPY_KEY", ["capy_"], String.raw`capy_[\w-]{43}(?![\w-])`),
  token("VERCEL_TOKEN", ["vc"], String.raw`vc[a-z]_[A-Za-z0-9]{20,}`),
  token("SENTRY_TOKEN", ["sntry"], String.raw`sntry[a-z]_[\w+/=-]{20,}`),
  token("NPM_TOKEN", ["npm_"], String.raw`npm_[A-Za-z0-9]{30,}`),
  token("PYPI_TOKEN", ["pypi-"], String.raw`pypi-[\w-]{30,}`),
  token("HUGGINGFACE_TOKEN", ["hf_"], String.raw`hf_[A-Za-z0-9]{20,}`),
  token("RESEND_KEY", ["re_"], String.raw`re_[A-Za-z0-9]{6,12}_[A-Za-z0-9]{16,}`),
  token("TAILSCALE_KEY", ["tskey-"], String.raw`tskey-[\w-]{16,}`),
  token("INFISICAL_TOKEN", ["st."], String.raw`st\.[0-9a-f]{24}\.[\w.-]{20,}`),
  token("DOPPLER_TOKEN", ["dp."], String.raw`dp\.(?:st|pt|ct|sa|scim|audit)\.[\w.-]{20,}`),
  token("ONEPASSWORD_TOKEN", ["ops_eyJ"], String.raw`ops_eyJ[\w+/=-]{20,}`, always),
  token("HASHICORP_VAULT_TOKEN", ["hvs.", "hvb.", "hvr."], String.raw`hv[sbr]\.[\w-]{20,}`),
  token("POSTHOG_KEY", ["phx_", "phs_"], String.raw`ph[xs]_[A-Za-z0-9]{20,}`),
  token("SENDGRID_KEY", ["SG."], String.raw`SG\.[\w-]{16,}\.[\w-]{16,}`),
  token("TWILIO_KEY", ["SK"], String.raw`SK[0-9a-f]{32}(?![0-9A-Za-z])`),
  token("DISCORD_TOKEN", ["."], String.raw`[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}`),
  token("TELEGRAM_TOKEN", [":AA"], String.raw`\d{8,10}:AA[\w-]{33}(?![\w-])`),
  token("FAL_KEY", [":"], String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{32}(?![0-9a-f])`),
  token("VALTOWN_TOKEN", ["vtwn_"], String.raw`vtwn_[A-Za-z0-9]{16,}`),
  token("NOTION_TOKEN", ["ntn_", "secret_"], String.raw`ntn_[A-Za-z0-9]{30,}|secret_[A-Za-z0-9]{43}(?![A-Za-z0-9])`),
  token("CLOSE_KEY", ["api_"], String.raw`api_[A-Za-z0-9]{18,}\.[A-Za-z0-9]{18,}`),
  token("INTERCOM_TOKEN", ["dG9r"], String.raw`dG9rO[A-Za-z0-9+/]{30,}={0,2}`),
  token("AIRTABLE_TOKEN", ["pat"], String.raw`pat[A-Za-z0-9]{14}\.[0-9a-f]{64}`),
  token("SUPABASE_KEY", ["sbp_", "sb_secret_"], String.raw`(?:sbp|sb_secret)_[\w-]{20,}`),
  token("CLOUDFLARE_TOKEN", ["cf", "v1.0-"], String.raw`cf(?:ut|at|k)_[A-Za-z0-9]{40,}|v1\.0-[0-9a-f]{24}-[0-9a-f]{100,}`),
  token("GRAFANA_TOKEN", ["gls", "glc_"], String.raw`gl(?:sa|c)_[\w+/=-]{20,}`),
  token("ELEVENLABS_KEY", ["sk_"], String.raw`sk_[0-9a-f]{40,}`),
  token("GROQ_KEY", ["gsk_"], String.raw`gsk_[A-Za-z0-9]{30,}`),
  token("XAI_KEY", ["xai-"], String.raw`xai-[A-Za-z0-9]{30,}`),
  token("PERPLEXITY_KEY", ["pplx-"], String.raw`pplx-[A-Za-z0-9]{30,}`),
  token("REPLICATE_TOKEN", ["r8_"], String.raw`r8_[A-Za-z0-9]{30,}`),
  token("DIGITALOCEAN_TOKEN", ["_v1_"], String.raw`do[opr]_v1_[0-9a-f]{40,}`),
  token("SHOPIFY_TOKEN", ["shp"], String.raw`shp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}`),
  token("DATABRICKS_TOKEN", ["dapi"], String.raw`dapi[0-9a-f]{32}`),
  token("FIGMA_TOKEN", ["figd_"], String.raw`figd_[\w-]{20,}`),
  token("ATLASSIAN_TOKEN", ["ATATT3"], String.raw`ATATT3[\w=-]{40,}`),
  token("AXIOM_TOKEN", ["xaat-", "xapt-"], String.raw`xa(?:at|pt)-[0-9a-f-]{36}`),
];
