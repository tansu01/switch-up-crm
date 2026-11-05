const config = require('../config');
const { displayBrisbane, inputBrisbane } = require('../lib/time');

module.exports = function viewLocals(req, res, next) {
  res.locals.admin = req.admin || null;
  res.locals.csrfToken = req.csrfToken || '';
  res.locals.currentPath = req.path;
  res.locals.businessTimezone = config.businessTimezone;
  res.locals.displayBrisbane = displayBrisbane;
  res.locals.inputBrisbane = inputBrisbane;
  res.locals.flash = req.query.notice || null;
  res.locals.flashType = req.query.noticeType === 'error' ? 'error' : 'success';
  next();
};
