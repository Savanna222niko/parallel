'use strict';

module.exports = {
  ...require('./constants'),
  ...require('./util'),
  ...require('./matcher'),
  ...require('./classifier'),
  ...require('./completeness'),
  store: require('./store'),
  collector: require('./collector'),
  report: require('./report'),
  profiles: {
    qilixiang: require('./profiles/qilixiang')
  },
  providers: {
    musicbrainz: require('./providers/musicbrainz'),
    coverart: require('./providers/coverart'),
    discogs: require('./providers/discogs'),
    publicweb: require('./providers/publicweb')
  }
};