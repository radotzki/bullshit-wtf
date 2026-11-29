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
    sentry: 'https://cbf5aaf3b4694fc2993289b77d2c7db6@sentry.io/144992',
    // FRIDAY GAME NIGHT (components/friday-push): the public key of the project's Web Push key pair
    // (Firebase console, Project settings, Cloud Messaging, Web Push certificates). The ping stays off
    // until this and firebaseConfig.appId (the web app's id, Project settings, General) are filled in.
    // Both are public, like the apiKey above. See DEPLOYING.md, "Friday game night".
    push: { vapidKey: '' }
};
