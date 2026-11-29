// Asks Google which of the permissions a release needs the deploy account holds on the project,
// before anything is released. It only reads: nothing in the project changes.
//
//   node .github/scripts/check-deploy-permissions.js <project id>
//
// Why: the Firebase tool asks Google the same question before every deploy (firebase-tools 15.35,
// src/requirePermissions.ts), but it only writes a missing permission to its debug file and
// goes on. So a run could release the functions and then be refused at the database rules or the
// site. This script asks once, for all three release steps, and stops the run on anything but a
// full yes.
//
// The question is the tool's own (src/gcp/iam.ts, testIamPermissions):
//   POST https://cloudresourcemanager.googleapis.com/v1/projects/<id>:testIamPermissions
//   header x-goog-user-project: <id>, body {"permissions": [...]}
// Google answers 200 with the permissions of the list that the caller holds. It needs the Cloud
// Resource Manager API (cloudresourcemanager.googleapis.com) to be on in the project, and for the
// header the permission serviceusage.services.use.
//
// The list is the tool's own, per target (src/deploy/index.ts, TARGET_PERMISSIONS, plus
// BASE_PERMISSIONS of src/requirePermissions.ts), copied below. When the installed tool lists
// more for these targets, those are asked too.
//
// Then, whatever that answer was, it reads whether the APIs the Friday timer (a scheduled function)
// needs are on: APIS below. An API that is off stops the run too, and is named.
//
// Three outcomes, and only the first lets the run go on:
//   - every permission is held: exit 0;
//   - one or more are missing: exit 1, each is named, with the release step that needs it;
//   - the question got no usable answer (an API is off, the sign-in failed, no network, the
//     answer is not what Google documents): exit 1, with Google's answer. Not knowing counts as no.
//
// Only an answer from the address that was asked counts. A redirect is not followed: it comes
// back as its own status (a 3xx), which is not a yes. And the sign-in and the question together
// get TOTAL_TIMEOUT: Google's library gives the sign-in no time-out of its own, and a sign-in that
// never answers would otherwise hold the release queue until the job's limit.
//
// The scope of the sign-in stays "cloud-platform", the one the Firebase tool itself uses for the
// release steps. A read-only scope may be enough for this question, but whether Google's token
// service and this API accept it for this account can only be seen on a run from master, where
// a wrong guess stops a release. So it is left as it is.
//
// The key: this script never opens the key file. Google's own library (google-auth-library, which
// the Firebase tool installs and uses) reads the file named by GOOGLE_APPLICATION_CREDENTIALS and
// puts the token on the request. The script sees neither, and prints only: permission names, the
// status of Google's answer, and from a JSON error the same few fields as firebase-refusal.js,
// each through its scrub().
const fs = require('fs');
const { scrub, errorFields } = require('./firebase-refusal.js');

const NEEDS = {
    'every step': ['firebase.projects.get'],
    '1. Deploy all functions': [
        'cloudfunctions.functions.list',
        'cloudfunctions.functions.create',
        'cloudfunctions.functions.get',
        'cloudfunctions.functions.update',
        'cloudfunctions.functions.delete',
        'cloudfunctions.operations.get',
    ],
    '2. Deploy the database rules': ['firebasedatabase.instances.update'],
    '3. Deploy the site': ['firebasehosting.sites.update'],
    // The Friday game-night send (fridayPushSend) is a scheduled function: the functions step makes
    // or updates its Cloud Scheduler job (firebase-tools, gcp/cloudscheduler.js: createOrReplaceJob
    // gets, then creates or patches the job; a removed schedule deletes it). The tool's own list has
    // none of these, so without them the functions went live and then the step failed, and the
    // rules and the site were never released. Role: Cloud Scheduler Admin.
    '1. Deploy all functions: the Friday timer (Cloud Scheduler)': [
        'cloudscheduler.jobs.get',
        'cloudscheduler.jobs.create',
        'cloudscheduler.jobs.update',
        'cloudscheduler.jobs.delete',
    ],
};
// The APIs a release needs on, beyond the one the question itself needs. A 1st-gen scheduled
// function needs both (firebase-functions, v1/cloud-functions.js, __requiredAPIs). When one is off
// the tool tries to switch it on itself, mid-run; switching an API on is the owner's step, never a
// side effect of a release, so the run stops before anything is released instead.
// The read is the tool's own (ensureApiEnabled.js, check): GET serviceusage.googleapis.com/v1/
// projects/<id>/services/<api>, which the tool already makes for every API before each deploy, so
// it needs nothing the account didn't already need (serviceusage.services.get).
const APIS = {
    'cloudscheduler.googleapis.com': 'Cloud Scheduler API',
    'pubsub.googleapis.com': 'Cloud Pub/Sub API',
};
const API_ORIGIN = 'https://serviceusage.googleapis.com';
// Where the owner is sent for the Friday timer's setup.
const FRIDAY_SETUP = 'DEPLOYING.md, "Friday game night", steps 3 and 4';
// The tool's name for each step's target.
const TARGETS = {
    '1. Deploy all functions': 'functions',
    '2. Deploy the database rules': 'database',
    '3. Deploy the site': 'hosting',
};
const ORIGIN = 'https://cloudresourcemanager.googleapis.com';
const PERMISSION = /^[a-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*){1,4}$/;
// In milliseconds: the question alone, and the sign-in and the question together.
const ASK_TIMEOUT = 30000;
const TOTAL_TIMEOUT = 60000;

// NEEDS, plus whatever the installed tool lists for the same targets. `toolList` is the tool's
// TARGET_PERMISSIONS, or null when it could not be read.
function wanted(toolList) {
    const out = {};
    for (const step of Object.keys(NEEDS)) {
        out[step] = [...NEEDS[step]];
        const more = toolList && TARGETS[step] ? toolList[TARGETS[step]] : null;
        for (const p of Array.isArray(more) ? more : []) {
            if (typeof p === 'string' && PERMISSION.test(p) && !out[step].includes(p)) {
                out[step].push(p);
            }
        }
    }
    return out;
}

function stepsOf(needs, permission) {
    return Object.keys(needs).filter(step => needs[step].includes(permission));
}

// `request` sends one request with the deploy account's sign-in and resolves to
// { status, data } for any answer; it rejects when there is none.
async function check(project, needs, request, origin = ORIGIN) {
    const permissions = [...new Set(Object.values(needs).flat())].sort();
    const place = `${origin.replace(/^https?:\/\//, '')}/v1/projects/${project}:testIamPermissions`;
    let answer;
    try {
        answer = await request({
            url: `${origin}/v1/projects/${project}:testIamPermissions`,
            method: 'POST',
            headers: { 'x-goog-user-project': project },
            data: { permissions },
        });
    } catch (e) {
        return { ok: false, kind: 'refused', lines: noAnswer(place, e) };
    }
    const status = answer && Number(answer.status);
    const data = answer ? answer.data : null;
    if (status !== 200) {
        const lines = [`${scrub(String(status))} to POST ${scrub(place)}`];
        const fields = errorFields(typeof data === 'string' ? data : JSON.stringify(data === undefined ? null : data));
        if (fields && fields.length) {
            for (const [k, v] of fields) {
                lines.push(`    ${k}: ${v}`);
            }
        } else {
            lines.push('    (the answer carried no JSON error; its text is not shown)');
        }
        if (status >= 300 && status < 400) {
            lines.push('    (a redirect: it is not followed, and only an answer from the address that was asked counts)');
        }
        return { ok: false, kind: 'refused', lines };
    }
    // Google leaves `permissions` out when the caller holds none of them.
    const held = data && typeof data === 'object' && !Array.isArray(data) ? data.permissions : null;
    if (!data || typeof data !== 'object' || Array.isArray(data) || (held !== undefined && !Array.isArray(held))) {
        return { ok: false, kind: 'refused', lines: [`200 to POST ${scrub(place)}`, '    (the answer is not the list Google documents; its text is not shown)'] };
    }
    const have = new Set((held || []).filter(p => typeof p === 'string'));
    const missing = permissions.filter(p => !have.has(p));
    if (missing.length) {
        return {
            ok: false,
            kind: 'missing',
            missing,
            lines: missing.map(p => `missing: ${scrub(p)}   (needed by: ${stepsOf(needs, p).join(', ')})`),
        };
    }
    return { ok: true, kind: 'held', lines: permissions.map(p => `held: ${scrub(p)}`) };
}

// Whether each API of APIS is on. Resolves to { ok, kind, off, lines }: 'held' when all are
// ENABLED, 'off' (with the APIs named) when Google says one is not, 'refused' for any answer
// that is not a plain state. All are asked, so one run names every API that is off.
async function checkApis(project, request, apis = APIS, origin = API_ORIGIN) {
    const off = [];
    const lines = [];
    let unknown = false;
    for (const api of Object.keys(apis).sort()) {
        const place = `${origin.replace(/^https?:\/\//, '')}/v1/projects/${project}/services/${api}`;
        let answer;
        try {
            answer = await request({
                url: `${origin}/v1/projects/${project}/services/${api}`,
                method: 'GET',
                headers: { 'x-goog-user-project': project },
            });
        } catch (e) {
            unknown = true;
            lines.push(...noAnswer(place, e));
            continue;
        }
        const status = answer && Number(answer.status);
        const data = answer ? answer.data : null;
        const state = status === 200 && data && typeof data === 'object' && !Array.isArray(data) ? data.state : undefined;
        if (state === 'ENABLED') {
            lines.push(`on: ${api}`);
        } else if (state === 'DISABLED') {
            off.push(api);
            lines.push(`off: ${api}   (${apis[api]}; needed by: 1. Deploy all functions, the Friday timer)`);
        } else {
            unknown = true;
            lines.push(`${scrub(String(status))} to GET ${scrub(place)}`);
            const fields = status === 200 ? null : errorFields(typeof data === 'string' ? data : JSON.stringify(data === undefined ? null : data));
            if (fields && fields.length) {
                for (const [k, v] of fields) {
                    lines.push(`    ${k}: ${v}`);
                }
            } else {
                lines.push('    (the answer is not the state Google documents; its text is not shown)');
            }
        }
    }
    if (unknown) {
        return { ok: false, kind: 'refused', off, lines };
    }
    if (off.length) {
        return { ok: false, kind: 'off', off, lines };
    }
    return { ok: true, kind: 'held', off, lines };
}

function reportApis(project, result) {
    if (result.ok) {
        return `The APIs a release needs are on in ${project}:\n\n` + result.lines.map(l => '  ' + l).join('\n');
    }
    const head = result.kind === 'off'
        ? `Deploy stopped, nothing released. ${result.off.length === 1 ? 'An API' : 'APIs'} the Friday timer needs ${result.off.length === 1 ? 'is' : 'are'} off in ${project}:`
        : `Deploy stopped, nothing released. Google did not say whether the APIs the Friday timer needs are on in ${project}:`;
    const what = result.kind === 'off'
        ? 'Switch it on in the Google Cloud console (APIs and services, Library), wait five minutes, then\n'
        : 'A 403 can mean the account lacks serviceusage.services.get (role "Service Usage Consumer"); a\n' +
          '"timed out" means Google or the network did not answer in time. Then\n';
    return head + '\n\n' + result.lines.map(l => '  ' + l).join('\n') + '\n\n' + what +
        `start a new run by hand on master. Do not re-run this one. See ${FRIDAY_SETUP}.`;
}

// Whether an error is a time-out: this script's own limit, the request library's ("network
// timeout at: ...", which carries no code and the name "Error"), or the system's. The error's
// text is only matched here, never printed.
function timedOut(e) {
    if (!e || typeof e !== 'object') {
        return false;
    }
    const code = typeof e.code === 'string' ? e.code : '';
    return /TIMEDOUT|TIMED_OUT|TIMEOUT|ABORT_ERR/.test(code) ||
        e.type === 'request-timeout' ||
        e.name === 'AbortError' || e.name === 'TimeoutError' ||
        (typeof e.message === 'string' && /\btime-?out\b|\btimed out\b/i.test(e.message));
}

// An error without an answer. Its own text can quote the request, so only these are shown: an
// HTTP status and JSON error if the sign-in itself was refused, that it was a time-out, else the
// error's code or name.
function noAnswer(place, e) {
    const res = e && e.response;
    if (res && res.status) {
        const lines = [`${scrub(String(res.status))} while signing in or asking ${scrub(place)}`];
        const d = res.data;
        if (d && typeof d === 'object') {
            const fields = errorFields(JSON.stringify(d)) || [];
            for (const [k, v] of fields) {
                lines.push(`    ${k}: ${v}`);
            }
            if (typeof d.error === 'string' && typeof d.error_description === 'string') {
                lines.push(`    description: ${scrub(d.error_description)}`);
            }
        }
        return lines;
    }
    if (timedOut(e)) {
        const seconds = Number.isFinite(e.seconds) ? ` after ${Number(e.seconds)} seconds` : '';
        const where = e.code === 'CHECK_TIMED_OUT' ? ' (the sign-in and the question together)' : '';
        return [`No answer from ${scrub(place)}: timed out${seconds}${where}`];
    }
    const code = e && (typeof e.code === 'string' || typeof e.code === 'number') ? e.code : (e && e.name) || 'error';
    return [`No answer from ${scrub(place)}: ${scrub(String(code)).slice(0, 80)}`];
}

function report(project, result) {
    if (result.ok) {
        return `The deploy account holds every permission the three release steps need on ${project}:\n\n` +
            result.lines.map(l => '  ' + l).join('\n');
    }
    if (result.kind === 'missing') {
        return `Deploy stopped, nothing released. The deploy account lacks ${result.missing.length === 1 ? 'a permission' : 'permissions'} on ${project}:\n\n` +
            result.lines.map(l => '  ' + l).join('\n') + '\n\n' +
            'Give the account a role that holds it (Google Cloud console, IAM; see DEPLOYING.md, "The Firebase\n' +
            'key"), wait five minutes, then start a new run by hand on master. Do not re-run this one.' +
            (result.missing.some(p => p.startsWith('cloudscheduler.'))
                ? `\nFor cloudscheduler.*: the role "Cloud Scheduler Admin". See ${FRIDAY_SETUP}.`
                : '');
    }
    return 'Deploy stopped, nothing released. Google did not say which permissions the deploy account holds,\n' +
        `so the run cannot know that a release on ${project} would be whole:\n\n` +
        result.lines.map(l => '  ' + l).join('\n') + '\n\n' +
        'A 403 that says an API is disabled names the API to switch on in the Google Cloud console (here\n' +
        'most likely cloudresourcemanager.googleapis.com, the Cloud Resource Manager API). A 403 without\n' +
        'that can mean the account lacks serviceusage.services.use (role "Service Usage Consumer"). A\n' +
        '"timed out" means Google or the network did not answer in time; a 3xx is a redirect, which is\n' +
        'never followed. Then start a new run by hand on master. Do not re-run this one.';
}

function toolPermissions() {
    try {
        return require('firebase-tools/lib/deploy').TARGET_PERMISSIONS || null;
    } catch (e) {
        return null;
    }
}

// The scope every request of the run signs in with, but one: the read of the live database
// rules, which hands in its own (live-rules.js, RULES_SCOPES).
const SCOPES = Object.freeze(['https://www.googleapis.com/auth/cloud-platform']);

// The real request: Google's library signs in with the key file and adds the token itself.
// `auth` and `limits` are given only by a test. `scopes` is what the sign-in asks for; each call
// of googleRequest() is a sign-in of its own, so a token never serves two sets of scopes.
function googleRequest(auth, limits = {}, scopes = SCOPES) {
    const ask = limits.ask || ASK_TIMEOUT;
    const total = limits.total || TOTAL_TIMEOUT;
    const work = async options => {
        if (!auth) {
            // `limits.GoogleAuth` stands in for Google's library in a test.
            const GoogleAuth = limits.GoogleAuth || require('google-auth-library').GoogleAuth;
            auth = new GoogleAuth({ scopes: Array.from(scopes) });
        }
        const client = await auth.getClient();
        const res = await client.request(Object.assign({}, options, {
            timeout: ask,
            responseType: 'json',
            retry: false,
            // A redirect is not followed: it comes back as its own 3xx answer, which is not a yes.
            redirect: 'manual',
            maxRedirects: 0,
            // Every answer comes back as an answer, whatever its status.
            validateStatus: () => true,
        }));
        // Should the library follow a redirect all the same, the answer is from another address.
        const from = res && res.request && res.request.responseURL;
        if (typeof from === 'string' && from && from !== options.url) {
            throw Object.assign(new Error('answer from another address'), { code: 'ANSWER_FROM_ANOTHER_ADDRESS' });
        }
        return { status: res.status, data: res.data };
    };
    // The sign-in has no time-out of its own in Google's library, so the whole of it gets one
    // here. The caller exits the process, so a request still open is not waited for.
    return options => {
        let timer;
        const late = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'CHECK_TIMED_OUT', seconds: total / 1000 })), total);
        });
        const done = work(options);
        done.catch(() => {});
        return Promise.race([done, late]).finally(() => clearTimeout(timer));
    };
}

async function main(project) {
    const toolList = toolPermissions();
    const needs = wanted(toolList);
    let result;
    try {
        result = await check(project, needs, googleRequest());
    } catch (e) {
        result = { ok: false, kind: 'refused', lines: ['The question could not be asked: ' + scrub(String((e && (e.code || e.name)) || 'error')).slice(0, 80)] };
    }
    // Asked whatever the first answer was, so one run names everything that is missing.
    let apis;
    try {
        apis = await checkApis(project, googleRequest());
    } catch (e) {
        apis = { ok: false, kind: 'refused', off: [], lines: ['The question could not be asked: ' + scrub(String((e && (e.code || e.name)) || 'error')).slice(0, 80)] };
    }
    let out = report(project, result);
    if (!toolList) {
        out += '\n\n(The installed Firebase tool\'s own list could not be read; the list in this script was asked.)';
    }
    out += '\n\n' + reportApis(project, apis);
    console.log(out);
    if (!result.ok) {
        const title = result.kind === 'missing' ? 'Deploy stopped, nothing released: a permission is missing' : 'Deploy stopped, nothing released: permissions unknown';
        console.log('::error title=' + title + '::' + result.lines.map(l => l.trim()).join('; ').replace(/[\r\n]+/g, ' '));
    }
    if (!apis.ok) {
        const title = apis.kind === 'off' ? 'Deploy stopped, nothing released: an API is off' : 'Deploy stopped, nothing released: API state unknown';
        console.log('::error title=' + title + '::' + apis.lines.filter(l => !l.startsWith('on: ')).map(l => l.trim()).join('; ').replace(/[\r\n]+/g, ' ') + '. See ' + FRIDAY_SETUP);
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### The deploy account\'s permissions\n\n```\n' + out.replace(/```/g, "'''") + '\n```\n');
    }
    return result.ok && apis.ok ? 0 : 1;
}

if (require.main === module) {
    const project = process.argv[2];
    if (!project || !/^[a-z][a-z0-9-]{4,29}$/.test(project)) {
        console.error('Usage: check-deploy-permissions.js <project id>');
        process.exit(1);
    }
    main(project).then(code => process.exit(code), () => {
        // Never print an unknown error: it could quote the request.
        console.log('::error title=Deploy stopped, nothing released::The permission check failed in a way it does not know.');
        process.exit(1);
    });
}

module.exports = { NEEDS, TARGETS, APIS, checkApis, reportApis, SCOPES, ASK_TIMEOUT, TOTAL_TIMEOUT, wanted, check, report, googleRequest, noAnswer };
