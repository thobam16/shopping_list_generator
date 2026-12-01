// Only configure the separate Cook project. The original project is blocked in src/model.js.

// The separate Cook project. The legacy database cannot be used by the data layer.
export const cookCloudConfig = {
  apiKey: 'AIzaSyBGbcel75BpKZso4Uy9wWLFoP3o2VoslOA',
  authDomain: 'cook-1d0bf.firebaseapp.com',
  projectId: 'cook-1d0bf',
  storageBucket: 'cook-1d0bf.firebasestorage.app',
  messagingSenderId: '825710850242',
  appId: '1:825710850242:web:c5442e71b982bded1d8b5b'
};

export const firebaseConfig = cookCloudConfig;
