<?php
// Sub-plans share their parent equally (design §08, v0.51): with n sub-plans each counts 1/n of the parent's
// completion, and adding or removing one re-divides at once. The hand-entered share "占上级 %" is gone.
return array('up' => array(
    "ALTER TABLE `plans` DROP COLUMN `local_weight`",
));
