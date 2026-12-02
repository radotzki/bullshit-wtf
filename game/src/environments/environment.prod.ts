export const environment = {
    production: true,
    cloudfunctions: 'https://us-central1-bullshit-wtf-prod.cloudfunctions.net/',
    firebaseConfig: {
        apiKey: 'AIzaSyCJSG67ebU9Bo-bvsCwJ9WcMnjHiBKwyhA',
        authDomain: 'bullshit-wtf-prod.firebaseapp.com',
        databaseURL: 'https://bullshit-wtf-prod.firebaseio.com',
        projectId: 'bullshit-wtf-prod',
        storageBucket: 'bullshit-wtf-prod.appspot.com',
        messagingSenderId: '1054623883511'
    },
    // The Discord Activity's app id (Discord Developer Portal > the app > General Information >
    // Application ID), the owner's app. A public id, not a secret. With it the game opened at
    // https://1574419275597353030.discordsays.com is the Activity's shell (app/portal/discord.ts); anywhere
    // else, bullshit.wtf included, the switch (portal.ts, runningInFrom) keeps the site as it is.
    discordClientId: '1574419275597353030',
    sentry: 'https://cbf5aaf3b4694fc2993289b77d2c7db6@sentry.io/144992'
};
