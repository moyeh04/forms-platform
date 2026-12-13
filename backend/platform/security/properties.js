/** Script properties, including the secret pepper of every hash. */

var Properties = (function () {
  /**
   * Reads a script property.
   *
   * @param {string} k Its name, one of `Constants.PROPS`.
   * @return {?string} Its value, or null when it is not set.
   */
  function getProp(k) {
    return RequestMemo.prop(k);
  }

  /**
   * Reads every script property.
   *
   * @return {!Object<string, string>} Every stored property.
   */
  function getAllProps() {
    return RequestMemo.props();
  }

  /**
   * Reads one script property directly from storage, bypassing per-request
   * memoization, for write-revision checks and dirty-mark verification.
   *
   * @param {string} k Its name.
   * @return {?string} Its live value, or null when not set.
   */
  function getPropFresh(k) {
    return PropertiesService.getScriptProperties().getProperty(k);
  }

  /**
   * Writes a script property.
   *
   * @param {string} k Its name, one of `Constants.PROPS`.
   * @param {string} v Its value.
   */
  function setProp(k, v) {
    var s = String(v);
    PropertiesService.getScriptProperties().setProperty(k, s);
    RequestMemo.setProp(k, s);
  }

  /**
   * Writes several script properties in one batched call and updates the
   * per-request property snapshot in place.
   *
   * @param {!Object<string, string>} batch The property map to store.
   */
  function setProps(batch) {
    PropertiesService.getScriptProperties().setProperties(batch, false);
    Object.keys(batch).forEach(function (k) {
      RequestMemo.setProp(k, batch[k]);
    });
  }

  /**
   * Deletes a script property.
   *
   * @param {string} k Its name, one of `Constants.PROPS`.
   */
  function deleteProp(k) {
    PropertiesService.getScriptProperties().deleteProperty(k);
    RequestMemo.deleteProp(k);
  }

  /**
   * Gives the private random value that salts every stored hash, and makes
   * it the first time.
   *
   * @return {string} The pepper.
   */
  function pepper() {
    var p = getProp(Constants.PROPS.PEPPER);
    if (!p) {
      p = Crypto.uuid() + Crypto.uuid();
      setProp(Constants.PROPS.PEPPER, p);
    }
    return p;
  }

  return { pepper, setProp, setProps, getProp, getPropFresh, deleteProp, getAllProps };
})();
